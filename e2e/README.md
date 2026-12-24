# Phase 12 browser check (Selenium + headless Firefox)

Drives the **built** client (`vite preview`) against a real API and a **test-named, freshly seeded** MongoDB database (it wipes it). It logs in as Accounts Manager / Cashier / Receptionist, loads all 13 Phase 12 pages at desktop (1280) and narrow mobile widths, fails on horizontal overflow, console errors, unhandled rejections and any HTTP >= 400, and runs three UI workflows (expense create → approve → pay; refund request; cashier shift open → live expected cash → close with a shortage).

Requirements: `mongod` on 127.0.0.1:27017, Node, `pip install selenium`, Firefox and geckodriver. `phase12_browser.sh` uses the paths used in the build environment (`/tmp/mamba/envs/...`); adjust `binary_location` / `Service(...)` in the `.py` and the `mongod` line in the `.sh` for your machine, then: `npm --prefix client run build && bash e2e/phase12_browser.sh`.
