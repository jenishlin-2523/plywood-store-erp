# Completion report

17 December 2026. It compares the app with the brief "Existing Project Analysis, Feature Completion, Enhancement and Testing" and with the original requirements PDF.

**Result:** every requested feature is in the app and passes its tests on one computer. Three items are marked Partially Completed because they also need something outside the code: a hosted server with https, and a check on real phones. Nothing is marked Not Implemented.

The numbers in the tables are the test numbers from section 8 of the brief.

## 1. Status of each feature

### Missing features

| | Feature | Status | What it does and how it was checked |
|---|---|---|---|
| 2.1 | Product notes | Completed | Optional, shown on the product page, and included in import and export. Tests 1 to 3 |
| 2.2 | Fractional inches | Completed | ¼ ⅜ ½ ⅝ ¾ beside every width and height. Other fractions can be typed, such as 11 3/8. Shown on screen and on paper. Test 20 |
| 2.3 | Glass cutting | Completed | The sheet, many sizes and quantities, a cutting plan, required and remaining area. Saving takes the sheet out of stock and keeps each piece linked to it. Cancelling puts it all back. Tests 21 to 23 |
| 2.4 | Leftover glass | Completed | Each leftover has its own number, size, thickness and place. Search by size, use in the next cutting or on a bill, mark as waste, full history. Tests 12, 24, 25 |
| 2.5 | Rough bills | Completed | Own password, own numbers, typed items, marked on every print. No effect on stock, sales, GST or reports. Tests 36, 37 |
| 2.6 | Shared database and sync | **Partially Completed** | The server and the sync work and were tested with several browsers on one computer, including two people selling the last sheet. Tests 54, 55, 58. **Still needed:** a place to host it. Nothing has been deployed |
| 2.7 | Installable app | **Partially Completed** | Manifest, icons, splash screen, service worker and offline viewing work in Microsoft Edge. Saving is blocked while offline, so stock cannot go wrong. Tests 56, 57. **Still needed:** an https address, and installing it once on a real phone |
| 2.8 | Three-month archive | Completed | The number of months can be changed. Started by hand, or daily when that setting is on. Nothing is deleted, unpaid or unfinished records stay, reports still count them, and they can be brought back. Test 50 |

### Features that were partly there

| | Feature | Status | What it does and how it was checked |
|---|---|---|---|
| 3.1 | Thickness | Completed | Own field in mm, inches and more. Search, filter, and used in glass work. Test 4 |
| 3.2 | Cost, selling price, MRP | Completed | Bills start with the selling price. Profit uses the cost on the day of the sale. Changing one never changes another. Test 5 |
| 3.3 | GST or without GST on each bill | Completed, one point to confirm | Saved with the bill, shown in print and reports, and not affected by later tax changes. Tests 27, 28, 47. See question 2 |
| 3.4 | Final agreed amount | Completed | Shows the calculated total and the difference, asks for a reason, needs a permission, and is in the audit log and a report. Test 33 |
| 3.5 | Glass calculation | Completed, **Requires Business Confirmation** | The working is shown line by line and is the same on bills, rough bills and reports. The existing rounding was kept. See question 1 |
| 3.6 | Purchase orders | Completed | Expected date, tax, charges, receiving in parts, and ordered, received and pending shown apart. Stock changes only on receiving. Tests 40 to 44 |

### Barcodes, raw materials, billing and general points

| | Feature | Status | What it does and how it was checked |
|---|---|---|---|
| 4.1 | Scanning with a USB or Bluetooth scanner, and typing | Completed | **Scan Barcode** is at the top of Billing. An unknown code can be registered or linked without leaving the bill. Tests 14, 15, 17, 18. The scanner was imitated by fast typing, which is how these scanners send codes |
| 4.1 | Scanning with a phone camera | **Partially Completed** | A label printed by the app was read from a simulated camera. Test 16. **Still needed:** a check on the shop's phones, which needs https |
| 4.2 | Barcodes in the Product Master | Completed | Type, scan or generate. Several for one product, never the same one on two products. Labels can be printed. Tests 6, 19 |
| 5.1 | Raw materials on bills | Completed | Search, stock, rate, GST, several on one bill. Tests 30, 34, 49 |
| 5.2 | Stock types kept apart | Completed | Finished products, raw materials, leftovers and waste each have their own stock, history and report lines. Tests 11, 48, 49 |
| 5.3 | Raw material rules | Completed | Drafts and rough bills take nothing. Cancelling or changing a bill puts stock back. Stock cannot go below zero unless a setting allows it. Tests 34, 35, 38 |
| 6 | One billing screen | Completed | Products, codes, raw materials and cut glass on the same bill. Tests 26 to 33 |
| 7 | Screens, data, permissions, stock accuracy | Completed | All 79 pages opened without errors or cut-off content at desktop, tablet and phone width. Permissions are checked again on the server. Tests 13, 51 to 53 |

**Original PDF:** all of its phase 1 is covered: dashboard, Product Master, inventory, billing with area calculation, cash, card and UPI, logins and roles, audit log and settings. It leaves purchase orders out of scope and the newer brief asks for them, so they are included. It suggests a different framework. The existing one was kept, because the brief says not to replace it.

## 2. Files

**Changed**

- `README.md`, `test_app.py`
- `app/index.html`, `app/css/app.css`, `app/css/print.css`
- `app/js/main.js`, `app/js/demo.js`, `app/js/core/util.js`, `app/js/data/db.js`
- `app/js/docs/`: documents, pdf
- `app/js/domain/`: audit, auth, backup, importer, masters, parties, permissions, production, products, purchases, reports, sales, settings, stock, tax
- `app/js/ui/`: base, form, pickers, shell
- `app/js/views/`: billing, dashboard, import, inventory, login, parties, production, products, purchases, reports, sales, settings

**New**

- `server/`: index, app, store, see, load
- `app/js/data/`: schema, remote
- `app/js/domain/`: archive, barcodes, glass, migrate, ops, rough
- `app/js/views/`: archive, glass, rough, scanner
- `app/js/docs/labels.js`, `app/js/pwa.js`, `app/js/vendor/zxing.min.js` with its licence
- `app/sw.js`, `app/manifest.webmanifest`, `app/icons/`
- `package.json`, `.env.example`, `.gitignore`, `.dockerignore`, `Dockerfile`, `docker-compose.yml`, `Caddyfile`
- `test_features.py`, `test_server.py`, `docs/`

## 3. Database

- **Version 3.** New stores: `barcodes`, `drafts`, `cuts`, `pieces`, `pieceMoves`, `roughBills`. New optional product fields: thickness, selling price, barcodes, notes.
- **Upgrade:** runs by itself when the app is opened, or when an old backup is restored. Roles that already exist get the new permissions that match what they could do before.
- **Checked:** 234 sample records made with the previous version were opened in this one. All business records were identical afterwards, old logins worked, the old report totals matched, and an old bill could be cancelled.
- **Shared server:** SQLite, one table for each store with the same names, plus tables for sessions, deleted records and finished actions. Every action is one transaction.

## 4. Server requests

There were none before. [README.md](../README.md#server-requests) lists them. The actions that can be sent are in `app/js/domain/ops.js`. Anything else is refused.

## 5. Settings, installation and deployment

See [README.md](../README.md#shared-server). No environment variable is required. The install, import, restore and check commands were each run in an empty folder with only the files the Docker image gets.

## 6. Test results

| Tests | Result |
|---|---|
| `test_app.py`, the first acceptance list | 208 of 208 |
| `test_features.py`, tests 1 to 53, records in the browser | 87 of 87 |
| `test_features.py --server`, the same with records on the server | 87 of 87 |
| `test_server.py`, tests 54 to 58 and security | 33 of 33 |
| 5,000 products and 20,000 bills on the server | Saving a bill takes about 30 ms. Pages and reports open in about 0.1 s or less. First sign-in takes about 4 s |

Problems found by testing and fixed:

- On a new installation, billing staff could cancel bills.
- Converting between square feet and square metres left out the selling price and the low-stock level.
- A "code is unknown" message stayed after the code had been registered.
- The time limit of the rough bill password depended on the clock of the device.
- README commands for import and restore lost their options in Windows PowerShell.

## 7. Screenshots

In [screenshots](screenshots). All records in them are made up.

## 8. Limitations

- Not tested on a real phone, with a real barcode scanner, or on a real printer.
- The Docker files were checked for correct syntax but not built, because Docker was not running on this computer.
- While offline, the app shows records but does not save. This is on purpose, to protect stock.
- The shared server is one program with one database file. That suits a shop. It cannot be spread over several servers.
- The present Vercel project only serves files. It cannot hold the shared database.
- Without the server, records stay in one browser, as before.
- iPhones show the app's own splash screen after opening, not the one some Android phones draw.
- Purchase orders are for products. Raw materials are received on the Raw materials page.
- Extra charges on an order are part of its total. They are not added to the cost of each item.

## 9. Questions for the business

1. **Rounding of glass area.** Now: total area to 2 decimals, money to 2 decimals, and an optional round-off to the rupee. Many glass shops round each side up to the next inch or more. That is a setting, and it is off. What is the shop's rule?
2. **Bills without GST.** Selling prices now include GST, and a bill without GST keeps the same price. Should the tax be taken off the price instead? Please ask the accountant when such a bill may be given.
3. **Cancelling a bill** that was already in a GST return: allow it, or only allow a credit note?
4. **Who may** change the final amount, choose Without GST, cancel bills, open rough bills and see the archive? The present choice is in Settings, Roles and permissions.
5. **Smallest leftover** worth keeping? Now: 6 inches on the short side and 1 square foot.
6. **Raw materials without a selling price** are offered at cost, and the bill screen says so. Is that right?
7. **Archive:** are three months right for every kind of record, and should it run daily by itself? Now it waits for someone to start it.
8. **Hosting:** where should the server run, who owns the account and the domain, and where is the second copy of the backups kept?
