# Inventory ERP

Products, stock, purchasing, production, billing and reports, in a browser. It works without internet and has no build step.

## Open it

- Open `app/index.html` in Microsoft Edge or Google Chrome, or
- serve the folder: `python -m http.server 8790 --directory app`, then go to `http://127.0.0.1:8790/`

The first visit asks for a company name and creates the owner's login.

To look around with sample records, add `?demo` to the address (`?demo=staff` for a staff login). Sample records are kept in a separate database.

**Always use the same address and the same browser.** The browser keeps separate data for each address, so a copy opened from the disk and a copy opened from a web address do not share records.

## Where the data is

All records are stored in this browser, on this device. There is no server.

- Clearing the browser's site data erases everything. Download a backup regularly from Settings, Backup and data.
- Two computers do not share stock or bills.
- Logins and roles control what staff see and do in the app. They do not protect the data from someone with technical access to the computer.

## First set-up

1. Settings, Company profile: name, logo, address, GSTIN. They appear on the sign-in page, menu, documents and reports.
2. Settings, Tax (GST): switched off until you turn it on and enter the rates. Confirm the rates with your accountant.
3. Product Master, Import Excel: upload the sheet, match its columns, correct any rows marked with a problem, then import.
4. Settings, Users: add staff and choose a role for each.

The product sheet has nine columns, in this order: Category, Brand, Name, Quantity, Unit, Rack, Code, Purchase price, MRP. None of them is mandatory. Every row with anything in it is imported, even a single 0.

Products and raw materials also have a Measurement box, such as `20 sqft x 40 sqft`. Each size has its own unit, and + and − add or remove a size. Set the units to choose from, and how many sizes to start with, in Settings, Products. In a product sheet it is an optional tenth column, headed Measurement, Size or Dimension. Two products with the same name and different measurements are kept as two products. It is shown to staff and is not printed on customer bills.

To start again with a new sheet, use Settings, Backup and data, Delete all records. It keeps the company profile, settings and logins.

Other forms ask only for what they cannot work without: a username, password and role for a login; a product and quantity for a stock entry, order or receipt; a selling price on a bill; an amount for a payment; a rack to move to; and a name for a category, brand, unit or role.

A message appears when a product reaches its low-stock level. Change the level, or turn the message off, in Settings, Inventory.

## Rules the app keeps

- Racks and codes are never made up. A blank rack stays blank.
- Products may share a code. Scanning a shared code in Billing asks which product is meant.
- Importing the same sheet again finds the products already saved by code, category, brand, name and measurement, and does not add them twice.
- The rack and the purchase price never appear on customer bills, PDFs, bill exports or WhatsApp messages. Customer documents are built only from the list of allowed fields in `docs/documents.js`.
- Stock changes only through recorded movements, saved together with the bill or receipt that caused them.
- A saved document keeps the company details, prices and tax it was made with.
- A price above the MRP is refused.

## Code layout

| Folder | What it holds |
|---|---|
| `app/js/core` | Small helpers, number and date formats |
| `app/js/data/db.js` | The only file that reads or writes the database |
| `app/js/domain` | Business rules: stock, tax, sales, purchases, production, permissions. No screen code |
| `app/js/ui` | Shared interface parts: forms, tables, pickers, menu |
| `app/js/docs` | Printed documents and PDFs |
| `app/js/views` | One file per area of the app |
| `app/js/vendor` | Excel, PDF and QR libraries, stored with the app |

The files are ordinary scripts that share one `ERP` object. `app/index.html` lists them in load order.

### Moving to a server

Rewrite `app/js/data/db.js` to call your server, keeping its functions (`open`, `list`, `get`, `tx`, `dump`, `restore`). The server must also check permissions, stock and document numbers itself, because checks made in a browser can be bypassed. Logins in `domain/auth.js` must move to the server too.

## Tests

```
pip install playwright openpyxl pypdf pillow
python test_app.py
```

The tests use the real screens in Microsoft Edge, with made-up records in a temporary browser profile. Tests 1 to 44 follow the acceptance list, and those marked X are extra.
