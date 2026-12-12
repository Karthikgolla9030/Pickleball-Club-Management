"""
Aught2 Pickleball — WebSocket Connection & Channel Manager

Delivery Semantics:
    **Once per active authorized WebSocket connection** (`event_id` deduplicated
    per socket). If the same authenticated user is connected from multiple tabs
    or devices, each active session receives the event once. Overlapping channel
    memberships (e.g., user + role-permission + club + platform) or cross-worker
    Redis Pub/Sub relays never deliver the same `event_id` twice to one socket.
"""
from __future__ import annotations

import asyncio
from collections import deque
import json
import logging
from typing import Any
from uuid import UUID

from fastapi import WebSocket
from starlette.websockets import WebSocketState

from app.core.redis_pubsub import RedisEventBridge, redis_bridge

logger = logging.getLogger(__name__)

_SEEN_EVENT_CACHE_SIZE = 256


class WebSocketManager:
    """
    Manages local worker WebSocket connections organized by user and authorization
    channels, with cross-worker distribution via an attached RedisEventBridge.
    """

    def __init__(self, bridge: RedisEventBridge | None = None) -> None:
        # user_id (str) -> set[WebSocket]
        self._user_connections: dict[str, set[WebSocket]] = {}
        # channel_id (str) -> set[WebSocket]
        self._club_connections: dict[str, set[WebSocket]] = {}
        # websocket -> set of channel_ids subscribed to
        self._socket_clubs: dict[WebSocket, set[str]] = {}
        # websocket -> user_id
        self._socket_user: dict[WebSocket, str] = {}
        # websocket -> (insertion-order deque, fast lookup set) of recent event_ids
        self._socket_seen_events: dict[WebSocket, tuple[deque[str], set[str]]] = {}
        self._lock = asyncio.Lock()
        self._bridge: RedisEventBridge = bridge if bridge is not None else redis_bridge

    def set_redis_bridge(self, bridge: RedisEventBridge) -> None:
        """Bind a RedisEventBridge instance (useful in multi-worker tests or custom wiring)."""
        self._bridge = bridge

    @property
    def total_connections(self) -> int:
        """Current count of active WebSocket connections on this worker."""
        return len(self._socket_user)

    async def connect(
        self,
        websocket: WebSocket,
        user_id: str,
        club_ids: list[str] | None = None,
    ) -> None:
        """Register an authenticated WebSocket connection and its server-authorized channels."""
        if getattr(websocket, "client_state", None) == WebSocketState.CONNECTING:
            await websocket.accept()
        async with self._lock:
            if user_id not in self._user_connections:
                self._user_connections[user_id] = set()
            self._user_connections[user_id].add(websocket)
            self._socket_user[websocket] = user_id
            self._socket_clubs[websocket] = set()
            self._socket_seen_events[websocket] = (deque(maxlen=_SEEN_EVENT_CACHE_SIZE), set())

            if club_ids:
                for cid in club_ids:
                    cid_str = str(cid)
                    if cid_str not in self._club_connections:
                        self._club_connections[cid_str] = set()
                    self._club_connections[cid_str].add(websocket)
                    self._socket_clubs[websocket].add(cid_str)

        logger.info(
            "WebSocket connected: user=%s, channel_count=%d (total user sockets: %d)",
            user_id,
            len(club_ids or []),
            len(self._user_connections.get(user_id, set())),
        )

    async def disconnect(self, websocket: WebSocket) -> None:
        """Clean up disconnected WebSocket from all user and club/permission channels."""
        async with self._lock:
            user_id = self._socket_user.pop(websocket, None)
            if user_id and user_id in self._user_connections:
                self._user_connections[user_id].discard(websocket)
                if not self._user_connections[user_id]:
                    del self._user_connections[user_id]

            subscribed_clubs = self._socket_clubs.pop(websocket, set())
            for cid in subscribed_clubs:
                if cid in self._club_connections:
                    self._club_connections[cid].discard(websocket)
                    if not self._club_connections[cid]:
                        del self._club_connections[cid]

            self._socket_seen_events.pop(websocket, None)

        logger.info("WebSocket disconnected: user=%s", user_id)

    async def subscribe_club(self, websocket: WebSocket, club_id: str) -> None:
        """Subscribe an existing authenticated connection to an authorized channel."""
        cid_str = str(club_id)
        async with self._lock:
            if cid_str not in self._club_connections:
                self._club_connections[cid_str] = set()
            self._club_connections[cid_str].add(websocket)

            if websocket in self._socket_clubs:
                self._socket_clubs[websocket].add(cid_str)

        logger.debug("Socket subscribed to channel: %s", cid_str)

    async def unsubscribe_club(self, websocket: WebSocket, club_id: str) -> None:
        """Unsubscribe an existing connection from a channel."""
        cid_str = str(club_id)
        async with self._lock:
            if cid_str in self._club_connections:
                self._club_connections[cid_str].discard(websocket)
                if not self._club_connections[cid_str]:
                    del self._club_connections[cid_str]

            if websocket in self._socket_clubs:
                self._socket_clubs[websocket].discard(cid_str)

        logger.debug("Socket unsubscribed from channel: %s", cid_str)

    async def subscribe_user_to_club(
        self,
        user_id: str | UUID,
        club_id: str | UUID,
        *,
        channels: list[str] | None = None,
    ) -> None:
        """Subscribe all active WebSocket connections of user_id to club/permission channels."""
        uid_str = str(user_id)
        target_channels = [str(ch) for ch in channels] if channels else [str(club_id)]
        async with self._lock:
            sockets = set(self._user_connections.get(uid_str, set()))
            if not sockets:
                return
            for ch in target_channels:
                if ch not in self._club_connections:
                    self._club_connections[ch] = set()
                for ws in sockets:
                    self._club_connections[ch].add(ws)
                    if ws in self._socket_clubs:
                        self._socket_clubs[ws].add(ch)

    async def unsubscribe_user_from_club(self, user_id: str | UUID, club_id: str | UUID) -> None:
        """Unsubscribe all active sockets of user_id from club_id, :staff, and :perm:* channels."""
        uid_str = str(user_id)
        cid_str = str(club_id)
        perm_prefix = f"{cid_str}:perm:"
        staff_ch = f"{cid_str}:staff"
        async with self._lock:
            sockets = set(self._user_connections.get(uid_str, set()))
            if not sockets:
                return
            matching_channels = [
                ch
                for ch in list(self._club_connections.keys())
                if ch == cid_str or ch == staff_ch or ch.startswith(perm_prefix)
            ]
            for ch in matching_channels:
                conns = self._club_connections.get(ch)
                if not conns:
                    continue
                for ws in sockets:
                    conns.discard(ws)
                    if ws in self._socket_clubs:
                        self._socket_clubs[ws].discard(ch)
                if not conns:
                    del self._club_connections[ch]

    async def evict_club(self, club_id: str | UUID) -> None:
        """Evict all sockets from a suspended/inactive club's base, :staff, and :perm:* channels."""
        cid_str = str(club_id)
        staff_ch = f"{cid_str}:staff"
        perm_prefix = f"{cid_str}:perm:"
        async with self._lock:
            matching_channels = [
                ch
                for ch in list(self._club_connections.keys())
                if ch == cid_str or ch == staff_ch or ch.startswith(perm_prefix)
            ]
            for ch in matching_channels:
                sockets = self._club_connections.pop(ch, set())
                for ws in sockets:
                    if ws in self._socket_clubs:
                        self._socket_clubs[ws].discard(ch)

    async def evict_user(
        self,
        user_id: str | UUID,
        *,
        reason: str = "Session revoked",
    ) -> int:
        """Force-disconnect all active WebSocket connections belonging to user_id."""
        uid_str = str(user_id)
        async with self._lock:
            sockets = list(self._user_connections.pop(uid_str, set()))
            for ws in sockets:
                self._socket_user.pop(ws, None)
                self._socket_seen_events.pop(ws, None)
                subscribed = self._socket_clubs.pop(ws, set())
                for ch in subscribed:
                    conns = self._club_connections.get(ch)
                    if conns:
                        conns.discard(ws)
                        if not conns:
                            del self._club_connections[ch]

        for ws in sockets:
            try:
                await asyncio.wait_for(ws.close(code=1008, reason=reason), timeout=2.0)
            except Exception:
                pass
        return len(sockets)

    async def _send_to_sockets(
        self,
        sockets: set[WebSocket],
        event: dict[str, Any],
    ) -> int:
        """
        Send a JSON-serialized event at most once per active socket using event_id deduplication.
        """
        if not sockets:
            return 0

        event_id = str(event.get("event_id")) if event.get("event_id") else None
        deliverable: list[WebSocket] = []

        if event_id:
            async with self._lock:
                for ws in sockets:
                    cache = self._socket_seen_events.get(ws)
                    if cache is None:
                        cache = (deque(maxlen=_SEEN_EVENT_CACHE_SIZE), set())
                        self._socket_seen_events[ws] = cache
                    order, seen_set = cache
                    if event_id in seen_set:
                        continue
                    if len(order) >= _SEEN_EVENT_CACHE_SIZE:
                        oldest = order.popleft()
                        seen_set.discard(oldest)
                    order.append(event_id)
                    seen_set.add(event_id)
                    deliverable.append(ws)
        else:
            deliverable = list(sockets)

        if not deliverable:
            return 0

        message_str = json.dumps(event)
        dead_sockets: list[WebSocket] = []
        sent_count = 0

        async def _send_one(ws: WebSocket) -> bool:
            try:
                await asyncio.wait_for(ws.send_text(message_str), timeout=5.0)
                return True
            except Exception as exc:
                uid = self._socket_user.get(ws, "unknown")
                logger.warning("Failed sending event to socket for user %s: %s", uid, type(exc).__name__)
                dead_sockets.append(ws)
                return False

        results = await asyncio.gather(*(_send_one(ws) for ws in deliverable))
        sent_count = sum(1 for ok in results if ok)

        for ws in dead_sockets:
            await self.disconnect(ws)

        return sent_count

    async def broadcast_local_targets(
        self,
        *,
        payload: dict[str, Any] | None = None,
        target_users: list[str] | None = None,
        target_channels: list[str] | None = None,
        exclude_user_id: str | UUID | None = None,
        broadcast_all: bool = False,
        control: dict[str, Any] | None = None,
    ) -> int:
        """
        Deliver an event to matching local sockets only (resolving union of targets
        while deduplicating per socket) and apply optional channel control actions.
        """
        sent_count = 0
        exclude_str = str(exclude_user_id) if exclude_user_id else None

        if payload is not None:
            candidate_sockets: set[WebSocket] = set()
            async with self._lock:
                if broadcast_all:
                    for s_set in self._user_connections.values():
                        candidate_sockets.update(s_set)
                else:
                    for uid in (target_users or []):
                        candidate_sockets.update(self._user_connections.get(str(uid), set()))
                    for ch in (target_channels or []):
                        candidate_sockets.update(self._club_connections.get(str(ch), set()))

                if exclude_str:
                    candidate_sockets = {
                        ws for ws in candidate_sockets if self._socket_user.get(ws) != exclude_str
                    }

            sent_count = await self._send_to_sockets(candidate_sockets, payload)

        if control:
            action = control.get("action")
            ctrl_club = control.get("club_id")
            ctrl_user = control.get("user_id")
            if action == "evict_club" and ctrl_club:
                await self.evict_club(ctrl_club)
            elif action == "evict_user" and ctrl_user:
                await self.evict_user(ctrl_user)
            elif action == "subscribe_user" and ctrl_user and ctrl_club:
                await self.subscribe_user_to_club(
                    ctrl_user,
                    ctrl_club,
                    channels=control.get("channels"),
                )
            elif action == "unsubscribe_user" and ctrl_user and ctrl_club:
                await self.unsubscribe_user_from_club(ctrl_user, ctrl_club)

        return sent_count

    async def deliver_event_reliable(
        self,
        *,
        payload: dict[str, Any] | None = None,
        target_users: list[str] | None = None,
        target_channels: list[str] | None = None,
        exclude_user_id: str | UUID | None = None,
        broadcast_all: bool = False,
        control: dict[str, Any] | None = None,
    ) -> tuple[int, bool]:
        """
        Deliver event/control locally AND publish across Redis Pub/Sub to peer workers.
        Returns `(local_sent, durable_publish_ok)`.
        When Redis is not configured (single-worker mode), `durable_publish_ok` is True;
        when Redis IS configured, returns True only if Redis accepted the publish.
        """
        local_sent = await self.broadcast_local_targets(
            payload=payload,
            target_users=target_users,
            target_channels=target_channels,
            exclude_user_id=exclude_user_id,
            broadcast_all=broadcast_all,
            control=control,
        )

        if not self._bridge.is_configured:
            return (local_sent, True)
        if not self._bridge.is_running:
            return (local_sent, False)

        pub_ok = await self._bridge.publish(
            {
                "origin_worker_id": self._bridge.worker_id,
                "payload": payload,
                "target_users": [str(u) for u in (target_users or [])],
                "target_channels": [str(c) for c in (target_channels or [])],
                "exclude_user_id": str(exclude_user_id) if exclude_user_id else None,
                "broadcast_all": bool(broadcast_all),
                "control": control,
            }
        )
        return (local_sent, bool(pub_ok))

    async def deliver_event(
        self,
        *,
        payload: dict[str, Any] | None = None,
        target_users: list[str] | None = None,
        target_channels: list[str] | None = None,
        exclude_user_id: str | UUID | None = None,
        broadcast_all: bool = False,
        control: dict[str, Any] | None = None,
    ) -> int:
        """
        Deliver event/control locally AND publish across Redis Pub/Sub to peer workers.
        """
        local_sent, _ = await self.deliver_event_reliable(
            payload=payload,
            target_users=target_users,
            target_channels=target_channels,
            exclude_user_id=exclude_user_id,
            broadcast_all=broadcast_all,
            control=control,
        )
        return local_sent

    async def handle_remote_envelope(self, envelope: dict[str, Any]) -> None:
        """Handle an incoming Redis Pub/Sub envelope from another backend worker."""
        origin = envelope.get("origin_worker_id")
        if origin and origin == self._bridge.worker_id:
            # Origin worker already delivered locally before/alongside publish
            return

        await self.broadcast_local_targets(
            payload=envelope.get("payload"),
            target_users=envelope.get("target_users"),
            target_channels=envelope.get("target_channels"),
            exclude_user_id=envelope.get("exclude_user_id"),
            broadcast_all=bool(envelope.get("broadcast_all", False)),
            control=envelope.get("control"),
        )

    async def broadcast_to_user(
        self,
        user_id: str | UUID,
        event: dict[str, Any],
    ) -> int:
        """Deliver an event strictly to all local active sockets belonging to user_id."""
        uid_str = str(user_id)
        async with self._lock:
            sockets = set(self._user_connections.get(uid_str, set()))
        return await self._send_to_sockets(sockets, event)

    async def broadcast_to_club(
        self,
        club_id: str | UUID,
        event: dict[str, Any],
        exclude_user_id: str | UUID | None = None,
    ) -> int:
        """Deliver an event to all local sockets subscribed to a channel."""
        cid_str = str(club_id)
        exclude_str = str(exclude_user_id) if exclude_user_id else None
        async with self._lock:
            sockets = set(self._club_connections.get(cid_str, set()))
            if exclude_str:
                sockets = {ws for ws in sockets if self._socket_user.get(ws) != exclude_str}
        return await self._send_to_sockets(sockets, event)

    async def broadcast_all(self, event: dict[str, Any]) -> int:
        """Broadcast an event to all connected local clients."""
        async with self._lock:
            all_sockets: set[WebSocket] = set()
            for s_set in self._user_connections.values():
                all_sockets.update(s_set)
        return await self._send_to_sockets(all_sockets, event)

    def get_connected_user_count(self) -> int:
        return len(self._user_connections)

    def is_user_connected(self, user_id: str | UUID) -> bool:
        return str(user_id) in self._user_connections

    async def shutdown(self) -> None:
        """Close all active WebSocket connections and clear channel subscriptions cleanly."""
        async with self._lock:
            sockets = list(self._socket_user.keys())
            self._user_connections.clear()
            self._club_connections.clear()
            self._socket_clubs.clear()
            self._socket_user.clear()
            self._socket_seen_events.clear()

        for ws in sockets:
            try:
                await asyncio.wait_for(
                    ws.close(code=1001, reason="Server shutting down"),
                    timeout=2.0,
                )
            except Exception:
                pass


# Global singleton instance
ws_manager = WebSocketManager()
