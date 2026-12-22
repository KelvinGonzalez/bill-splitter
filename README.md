# BillSplitter

A mobile-first, open-source web app for splitting receipts by highlighting prices with color-coded pens and running on-device OCR.

## Features
- **Receipt Highlighter + On-Device OCR:** Snap or upload a receipt, highlight items in each person's color, and let `tesseract.js` extract the amounts privately on your device (with local lighting flattening for glare/shadows).
- **Proportional Multiplier Math:** Highlight **Total**, **Tip** (or tap 15/18/20/22%), and optional **Subtotal** — tax and tip scale proportionally across everyone's items.
- **Custom Item Splits:** Overlap two colors on an item to share it, or tap any price pill to split by **Equal**, **Ratio** (e.g., `2:1`), or **Exact `$`**.
- **Groups, Quick Splits & Smart Settlements:** Track multiple bills across different payers, calculate minimal transfers, and match people who share payment apps (**Venmo, Zelle, ATH Móvil, PayPal, Cash App, Cash**) — including automatic bridge-person relays when two people don't share an app.
- **Live Cloud Sync (Optional Firebase Spark):** 1-tap invite links, real-time Firestore sync, compressed receipt photo sharing, and poster-only editing enforced by [firestore.rules](./firestore.rules).
- **Installable PWA:** Works offline with local IndexedDB caching.

## Local Development
```bash
npm install
npm run dev
```

## License
[MIT](./LICENSE)
