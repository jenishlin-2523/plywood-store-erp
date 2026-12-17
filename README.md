# Inventory ERP

Products, glass cutting, stock, purchasing, production, billing and reports, in a browser. No build step and no packages to install.

There are two ways to run it. The screens and rules are the same in both.

| | Shared server | One device |
|---|---|---|
| Start | `npm start`, then open the address it shows | open `app/index.html` |
| Records | one SQLite database on the server | in that browser only |
| Several devices | yes, all see the same stock and bills | no |
| Without a connection | look things up, no saving | works fully |
| Permissions | checked by the server | guide staff, but do not stop someone with technical access |

## Shared server

Needs [Node.js](https://nodejs.org) 22.13 or newer.

```
npm start
```

1. The window shows the address and, for a new server, a **setup code**.
2. Open the address, type the setup code, and create the owner's login.
3. Settings, Users: add staff and choose a role for each. They sign in on their own phone or computer at the same address.

Keep the window open. To start it with the computer, use Task Scheduler on Windows or a systemd service on Linux, or use Docker below.

### Bring in records from a device that worked on its own

1. On that device: Settings, Backup and data, **Download backup**.
2. On the new server, either sign in and use Settings, Backup and data, **Choose backup file**, or start it once with `node server/index.js --import erp-backup-2026-12-17.json`.

Logins, stock, bills and settings all come across. Stop using the old copy afterwards, because it does not follow the server.

### https

The camera, installing the app and opening it offline need **https**. Browsers allow them on `http://localhost`, but not on `http://192.168.x.x`. USB and Bluetooth scanners work without it. Pick one:

- **A domain name and Docker:** set `DOMAIN` in `.env`, then `docker compose up -d`. Caddy gets and renews the certificate by itself.
- **Your own certificate:** set `ERP_TLS_CERT` and `ERP_TLS_KEY`.
- **A reverse proxy or tunnel you already use:** send it to the server's port and set `ERP_TRUST_PROXY=1`.

### On a cloud machine

Any host that keeps a disk works: a small virtual machine, or a container with a persistent volume. One copy of the server must run, not several, because the database is one file. The static and serverless plans of hosts such as Vercel or Netlify cannot hold it.

```
cp .env.example .env        # set DOMAIN, and look at the other values
docker compose up -d
docker compose logs erp     # shows the setup code
```

To update: get the new files, then `docker compose up -d --build`. The records are in the volume and stay. Open pages show a message asking to reload.

### Settings of the server

Environment variables, or a file named `.env` next to `package.json`.

| Name | Default | Meaning |
|---|---|---|
| `PORT` | 8080 | Port to listen on |
| `HOST` | 0.0.0.0 | `127.0.0.1` accepts this computer only |
| `ERP_DATA` | `data` | Folder of the database |
| `ERP_BACKUP_DIR` | `data/backups` | Folder of the backups. Better on another drive |
| `ERP_BACKUP_KEEP` | 30 | Backups to keep of each kind |
| `ERP_SETUP_CODE` | made up at the start | Code for creating the first login, 8 characters or more |
| `ERP_TRUST_PROXY` | 0 | 1 when a reverse proxy in front adds `X-Forwarded-For` and `X-Forwarded-Proto` |
| `ERP_SESSION_HOURS` | 72 | Signs a device out after this long without use |
| `ERP_MAX_UPLOAD_MB` | 64 | Largest backup or import |
| `ERP_TLS_CERT`, `ERP_TLS_KEY` | | Certificate and key files, for https without a proxy |
| `TZ` | Asia/Kolkata | Decides the date on a bill |

### Backups

The server saves a copy every day, and one before anything is restored or deleted. Settings, Backup and data lists them, makes one at once, and puts one back. Copy the backup folder to another computer or drive regularly.

If the app cannot be opened: stop the server and run `node server/index.js --restore data/backups/erp-….db`, which puts the copy back and starts it again. The present records are saved first. `npm run check`, with the server stopped, tests the database and compares every stock figure with its movements.

### How devices stay in step

- A device never writes records. It sends an action, such as "save this bill", and the server runs the rules in `app/js/domain` for the signed-in user inside one database transaction.
- Actions run one after the other. When two people sell the last sheet, the first gets it and the second is told that it is gone.
- Opening the same product, order or customer on two devices and saving both: the second is told who changed it, and nothing is overwritten.
- If the connection drops during a save, pressing Save again does not save twice.
- Each device keeps a copy for looking things up, limited to what its user may see. Signing out removes it.

## One device

Open `app/index.html` in Microsoft Edge or Google Chrome. Records stay in that browser, for that address.

- Always use the same address and the same browser.
- Clearing the browser's site data erases everything. Download a backup regularly from Settings, Backup and data.

## Try it

Add `?demo` to the address for sample records, or `?demo=staff` for a staff login. They are kept in a separate database in that browser. The sample rough bill password is `rough123`.

## First set-up

1. Settings, Company profile: name, logo, address, GSTIN.
2. Settings, Tax (GST): switched off until you turn it on and enter the rates. Confirm the rates with your accountant.
3. Product Master, Import Excel: upload the sheet, match its columns, correct any rows marked with a problem, then import.
4. Settings, Glass cutting: smallest leftover worth keeping, and whether billed sides are rounded up.
5. Settings, Roles and permissions: who may change a final amount, choose Without GST, cancel bills, open rough bills and see the archive.

The product sheet has nine columns in this order: Category, Brand, Name, Quantity, Unit, Rack, Code, Purchase price, MRP. Measurement, Thickness, Selling price, Barcode and Notes are optional extra columns. No column is mandatory, and every row with anything in it is imported, even a single 0.

## What it does

- **Products:** notes, thickness, and separate purchase price, selling price and MRP. Several barcodes for one product. A barcode belongs to one product only.
- **Scan Barcode** in Billing: phone camera, USB or Bluetooth scanner, or typing. An unknown code can be registered or linked to a product without leaving the bill. Labels with Code 128 barcodes can be printed.
- **Glass:** sizes in inches with ¼ ⅜ ½ ⅝ ¾, or ft, mm, cm, m. The working is shown: size, area of one, number of pieces, rate.
- **Glass cutting:** choose a sheet or a leftover and enter the pieces. The app lays them out, takes the sheets out of stock, keeps the pieces and the leftovers with their own numbers, and records the rest as waste. Cancelling puts everything back.
- **Billing:** products, raw materials and cut glass on one bill, with or without GST, with an agreed final amount. Drafts do not touch stock. A saved bill can be cancelled or changed, and stock and payments follow.
- **Raw materials:** View, Edit and Delete on every row. Only a material that was never used can be deleted. One with stock or a past can be deactivated, and one set aside for production is left alone. Deleting needs its own permission.
- **Convert area units** (Categories, brands, units > Units): moves goods from square feet to square metres or back. It shows every quantity, price and stock value before and after, and saves all of it or none.
- **Purchase orders:** expected date, charges, receiving in parts, and ordered, received and pending quantities.
- **Rough bills:** behind their own password, marked on every print, and never part of stock, sales, GST or reports.
- **Archive:** finished records older than the chosen number of months leave the daily lists. Nothing is deleted, they still count in reports, and they can be brought back.

## Rules the app keeps

- Racks and codes are never made up. A blank rack stays blank.
- Products may share a Code, and scanning it asks which one is meant. A Barcode is unique.
- The rack, code and purchase price never appear on customer bills, PDFs, bill exports or WhatsApp messages. Customer documents are built only from the fields listed in `docs/documents.js`.
- Stock changes only through recorded movements, saved together with the bill, cutting or receipt that caused them.
- A saved document keeps the company details, prices, units and tax it was made with. When the unit of an item is converted later, goods that come back on an old bill are counted in the new unit.
- One square foot is 0.09290304 square metres. Converted quantities and prices are kept to 8 decimals and rounded only on screens and bills. Box, Kg, Nos, Pcs, Set, Sheet and Meter are never areas.
- A price above the MRP is refused. Changing a selling price never changes the purchase price.

## Code layout

| Path | What it holds |
|---|---|
| `app/js/core` | Small helpers, number and date formats |
| `app/js/data` | `schema.js` lists what is stored, `db.js` is the browser database, `remote.js` connects to the shared server |
| `app/js/domain` | Business rules, without screen code. The browser and the server run the same files. `ops.js` lists every action that saves |
| `app/js/ui`, `app/js/docs`, `app/js/views` | Interface parts, printed documents, and one file for each area |
| `app/js/vendor` | Excel, PDF, QR and barcode-reading libraries, stored with the app |
| `app/sw.js`, `app/manifest.webmanifest` | Installing the app and opening it offline |
| `server/app.js` | Sign-in, actions, sync, backups, files |
| `server/store.js` | The SQLite database, with the same calls as `data/db.js` |
| `server/see.js` | What each role is sent |

Records made by an earlier version are upgraded when they are opened. The upgrade only adds what is missing.

### Server requests

All are JSON by `POST` with the header `X-ERP: 1`, except the two marked GET.

| Path | Purpose |
|---|---|
| `/api/setup`, `/api/login`, `/api/logout` | First login, signing in and out. The session is an HttpOnly cookie |
| `/api/op/<area>.<action>` | Runs one action from `ops.js`: `{ id, args, have }`. The same `id` is never saved twice |
| `/api/sync` | What changed since the device last asked |
| `/api/events` (GET) | Tells the device that something changed |
| `/api/health` (GET) | For monitoring |

## Tests

```
pip install playwright openpyxl pypdf pillow
python test_app.py                  # the first acceptance list
python test_features.py             # tests 1 to 53 of the second brief, records in the browser
python test_features.py --server    # the same, records on the server
python test_server.py               # tests 54 to 58: several devices, lost connections, offline, installing
python test_units.py                # raw materials and area units, tests 1 to 18 of the third brief
python test_units.py --server       # the same, records on the server
```

They use the real screens in Microsoft Edge, with made-up records in temporary folders. The last results are in [docs/completion-report.md](docs/completion-report.md) and [docs/raw-materials-and-area-units.md](docs/raw-materials-and-area-units.md).
