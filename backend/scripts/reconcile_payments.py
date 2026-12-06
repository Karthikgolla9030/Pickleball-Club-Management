"""
Standalone payment reconciliation worker script.
Can be run manually or scheduled via cron / Render Cron Jobs:
    python -m scripts.reconcile_payments
"""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

# Ensure backend root is on sys.path when invoked directly
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.database import AsyncSessionLocal
from app.services.payment_reconciliation import PaymentReconciliationService


async def main() -> int:
    async with AsyncSessionLocal() as session:
        stats = await PaymentReconciliationService(session).reconcile_unresolved_batch(
            limit=200,
            trigger_source="cron_worker",
        )
    print(json.dumps(stats, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
