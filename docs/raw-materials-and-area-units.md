# Raw materials and area units

17 December 2026. View, Edit and Delete for raw materials, and the repair of Convert area units.

Both parts are finished and tested, with the records in the browser and on the shared server. All pictures show made-up records.

## 1. Why converting did not work

There was no single fault. Each of these was repeated with the old version before it was changed.

| | What went wrong | What happens now |
|---|---|---|
| 1 | The dialog offered Sq Ft and Sq M even when no product used them, and only said so after Convert was pressed. Raw materials on the unit were never mentioned and never converted | The number of goods is shown beside each unit. With nothing to convert, a message says why and the button stays off. Raw materials are included |
| 2 | A unit added by hand as "Sqft" was saved as a counted unit, so it never appeared in the list | Usual spellings are recognised. Nothing is merged, renamed or deleted |
| 3 | The factor was 10.7639 and results were rounded at once. 8 Sq Ft became 0.743 Sq M, and the stock value moved from ₹336.00 to ₹335.90 | The factor is 0.09290304. Results keep 8 decimals and are rounded only on screens and bills |
| 4 | The converted quantity had 3 decimals, but Sq M allows 2. After that the product could not be saved any more | Numbers that were not touched are accepted as they are |
| 5 | Bills, drafts, orders, cuttings and production made before the change ignored it. Cancelling a bill of 2 Sq Ft put back 2 Sq M | Every line knows which unit it was written in. Cancelling that bill puts back 0.186 Sq M |
| 6 | The same unit, or two units of the same measure, could be chosen | The second list offers only the opposite measure, and the save refuses anything else |
| 7 | Two devices converting at the same moment could convert twice | The second one finds nothing left and is told so |
| 8 | Reports added square feet and square metres together | A total of area is given only within one unit |

| Before | After |
|---|---|
| ![The old dialog](screenshots/27-convert-before.png) | ![The new dialog, with every figure before and after](screenshots/28-convert-after.png) |
| ![A converted product could not be saved](screenshots/29-converted-product-before.png) | ![The same product saves](screenshots/30-converted-product-after.png) |

## 2. What was added

### Raw materials

| Before | After |
|---|---|
| ![The list without actions](screenshots/21-raw-materials-before.png) | ![The list with View, Edit and Delete](screenshots/22-raw-materials-after.png) |

- **View** shows every detail and the movement history. Nothing can be changed there. [Picture](screenshots/23-raw-material-view.png)
- **Edit** opens the form with the saved values, with Save Changes and Cancel. The stock is shown but not editable, because Adjust material records why it changed. A missing name and a code or barcode that is already used are refused. The unit is fixed once there is stock or history in it, and the size is fixed while a batch planned with it is unfinished. [Picture](screenshots/24-raw-material-edit.png)
- **Delete** depends on what the material has been used for:

| The raw material | What Delete does |
|---|---|
| Never used and no stock | Asks, then deletes it. [Picture](screenshots/25-raw-material-delete.png) |
| Has stock, movements, bills or finished production | Offers Deactivate instead. Every record stays. [Picture](screenshots/26-raw-material-deactivate.png) |
| Set aside for production, in an unfinished batch, in an active bill of materials or on a draft bill | Refuses, and says what has to be finished first |

Deleting needs the new permission **Delete raw materials**. Roles that could already delete products have it. Others can be given it in Settings, Roles and permissions.

The Measurement moved under the material name to make room for the Actions column.

### Convert area units

1. Categories, brands, units > Units > **Convert area units**.
2. Choose the two units. The list shows quantity, purchase price, selling price, MRP and stock value before and after, for each item and in total.
3. Convert, then confirm.

Changed: products, raw materials if ticked, low-stock levels, bills of materials, unfinished batches, purchase orders not fully received, and cut glass priced by area. All of it is saved in one step, or none of it.

Not changed: saved bills, receipts, returns and finished production. They keep their unit, quantity and rate.

The unit of one product can also be changed on its own form. The quantity and prices on the form follow, and can be checked before saving.

## 3. The calculation

| | In Sq Ft | Calculation | In Sq M |
|---|---|---|---|
| Quantity | 500 | × 0.09290304 | 46.45152 |
| Purchase price | ₹40.00 | ÷ 0.09290304 | ₹430.5564, shown as 430.56 |
| Selling price | ₹65.00 | ÷ 0.09290304 | ₹699.6542, shown as 699.65 |
| MRP | ₹70.00 | ÷ 0.09290304 | ₹753.4737, shown as 753.47 |
| **Stock value** | **₹20,000.00** | quantity × purchase price | **₹20,000.00** |
| A small quantity | 8 at ₹42.00 = ₹336.00 | | 0.74322432 at ₹452.0842 = ₹336.00 |

Converting back gives the first figures again: 8 Sq Ft at ₹42.00.

## 4. Test results

The 18 tests of the brief, run through the app's own screens:

| | Test | Result |
|---|---|---|
| 1 | View the correct material | Passed |
| 2 | Edit and save | Passed |
| 3 | Edited values after a refresh | Passed |
| 4 | Delete an unused material | Passed |
| 5 | Prevent unsafe deletion | Passed |
| 6 | Movement history stays | Passed |
| 7 | Sq Ft to Sq M | Passed |
| 8 | Sq M to Sq Ft | Passed |
| 9 | Purchase and selling rates | Passed |
| 10 | Changing the unit in the Product Master | Passed |
| 11 | Quantity and valuation | Passed |
| 12 | Product counts in the Units table | Passed |
| 13 | Incompatible units refused | Passed |
| 14 | Still there after a refresh | Passed |
| 15 | Old invoices unchanged | Passed |
| 16 | Rollback and repeated clicks | Passed |
| 17 | Audit log | Passed |
| 18 | Billing and production still work | Passed |

| Suite | Records in the browser | Records on the server |
|---|---|---|
| `test_units.py`, new | 66 of 66 | 66 of 66 |
| `test_app.py` | 208 of 208 | |
| `test_features.py` | 87 of 87 | 87 of 87 |
| `test_server.py` | | 33 of 33 |

## 5. The records

- A copy of the shop's records was opened with the new version. Every product, movement, unit, brand and category was identical afterwards. Only the roles changed, by the new permission.
- On a copy, every product was set to Sq Ft, converted to Sq M and back. Quantities, prices and the total value were the same as at the start, and every balance was still the sum of its movements.
- Products, raw materials and units keep their ids. No sample data was added.

## 6. Good to know

- Sq M takes 2 decimals when someone types a quantity. For finer sales, set 3 under Units.
- Prices on bills have 2 decimals. A bill in the new unit can therefore differ by a few paise from the same glass billed in the old one. The stock value does not.
- A product whose quantity was already rounded by the old conversion keeps that rounded figure. Adjust the stock if it matters.
- After installing this version, reload the app on every device.

## 7. Files

New: `app/js/domain/units.js`, `test_units.py`, this page, and pictures 21 to 31.

Changed:

| | |
|---|---|
| Rules | `app/js/domain/`: `glass`, `importer`, `masters`, `migrate`, `ops`, `permissions`, `production`, `products`, `purchases`, `reports`, `sales`, `stock`. Also `app/js/core/util.js` and `app/js/data/schema.js` |
| Screens | `app/js/views/`: `billing`, `glass`, `inventory`, `masters`, `production`, `products`, `purchases`, `reports`. Also `app/js/ui/base.js`, `app/css/app.css` and `app/index.html` |
| Server | `server/index.js`, `server/load.js` |
| Tests and help | `test_app.py`, `README.md` |
