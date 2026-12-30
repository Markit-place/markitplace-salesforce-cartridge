# int_markitplace

Thin Salesforce B2C Commerce cartridge for SFRA. Version **1.1.0**.

It does three things:

1. **Affiliate checkout** — `Markitplace-Checkout` adds the products from a Markitplace redirect to the shopper’s SFRA session cart.
2. **Purchase notification** — when that checkout becomes an order, the cartridge POSTs the sale to Markitplace.
3. **Returns** — a scheduled job reports returned and cancelled units, so their commissions can be taken back.

Catalog and coupon sync do not use this cartridge. Those run through Commerce APIs configured with your Markitplace contact.

**Compatibility:** SFRA (`app_storefront_base` and `modules`). This cartridge does not run on SiteGenesis or on a composable storefront (Storefront Next / PWA Kit).

## Prerequisites

1. The site uses SFRA controllers.
2. You can log in to Business Manager and deploy code, edit the cartridge path, and create system-object attributes.
3. You have this `int_markitplace` folder (this repository, or the versioned zip from a GitHub Release).

## 1. Upload into an existing SFRA code version

Upload `int_markitplace` into the **same code version** that already contains your live SFRA cartridges (`app_storefront_base`, `modules`, and any custom storefront cartridges).

The instance must end up with:

```text
Cartridges/{codeVersion}/int_markitplace/package.json
Cartridges/{codeVersion}/int_markitplace/hooks.json
Cartridges/{codeVersion}/int_markitplace/README.md
Cartridges/{codeVersion}/int_markitplace/steptypes.json
Cartridges/{codeVersion}/int_markitplace/cartridge/controllers/Markitplace.js
Cartridges/{codeVersion}/int_markitplace/cartridge/scripts/checkout/checkoutHelpers.js
Cartridges/{codeVersion}/int_markitplace/cartridge/scripts/hooks/orderCreated.js
Cartridges/{codeVersion}/int_markitplace/cartridge/scripts/jobs/sendReturns.js
Cartridges/{codeVersion}/int_markitplace/cartridge/scripts/markitplace/api.js
Cartridges/{codeVersion}/int_markitplace/cartridge/scripts/markitplace/returns.js
```

If you create an empty code version, upload only this cartridge, and activate it, the storefront breaks with `Pipeline not found (Cart|Checkout)`. SFRA controllers are missing from the active version. That is not a Markitplace defect.

### WebDAV

1. Business Manager → **Administration → Site Development → Development Setup**.
2. Copy the Cartridges WebDAV URL, or build it:

```text
https://{host}/on/demandware.servlet/webdav/Sites/Cartridges/{codeVersion}/
```

3. Connect with Cyberduck, Transmit, WinSCP, or macOS Finder (**Go → Connect to Server…**) using your Business Manager username and password.
4. Copy the entire `int_markitplace` folder into `{codeVersion}/`.

Upload the folder as a sibling of `app_storefront_base`. Do not upload only `Markitplace.js` at the code-version root, and do not nest a second `int_markitplace` folder inside itself.

### sfcc-ci (optional)

From the directory that contains the `int_markitplace` folder (the root of this repository):

```bash
sfcc-ci client:auth

sfcc-ci cartridge:push int_markitplace \
  -i {host} \
  -c int_markitplace \
  --codeversion {codeVersion}
```

Flags vary by `sfcc-ci` version. The remote path must still be:

```text
Sites/Cartridges/{codeVersion}/int_markitplace/
```

### Verify

Business Manager → **Administration → Site Development → Code Deployment** → open the code version → confirm `int_markitplace/cartridge/controllers/Markitplace.js` is present.

## 2. Add the cartridge to the site path

1. Business Manager → **Administration → Sites → Manage Sites**.
2. Open the site Markitplace will use.
3. **Settings** → **Cartridges**.
4. Prepend `int_markitplace:` so it appears **before** `app_storefront_base`.

```text
Before:
  app_custom_storefront:app_storefront_base

After:
  int_markitplace:app_custom_storefront:app_storefront_base
```

That order matters. `checkoutHelpers.js` in this cartridge wraps SFRA `placeOrder` and fires the purchase-notify hook. If `app_storefront_base` comes first, the override does not run.

Save. Repeat only for other sites that will accept Markitplace checkouts.

## 3. Import the attributes and set the preferences

Import `metadata/system-objecttype-extensions.xml`:

1. Business Manager → **Administration → Site Development → Import & Export**.
2. Upload the file, then import it under **Meta Data**.

It adds these attributes. A `markitplaceId` you created by hand for version 1.0.0 is kept.

| Object | Attribute | Use |
| --- | --- | --- |
| Basket, Order | `markitplaceId` | Links the order to the Markitplace checkout |
| Order | `markitplaceReturns` | Total units returned so far, filled in by you or your order system |
| Order | `markitplaceReturnsSent` | What was already reported. Only the job writes it |
| Order | `markitplaceReturnsFailingSince` | Since when a return could not be sent. Only the job writes it |
| Site preferences | `markitplaceApiUrls` | API URLs, starting with `https://`. Leave it empty to use `https://apiv2.markit.place`. Invalid URLs are ignored and logged |
| Site preferences | `markitplaceSecret` | Secret that signs purchases and returns |

Then open **Merchant Tools → Site Preferences → Custom Site Preferences → Markitplace** and enter the secret your Markitplace contact gave you. Do it for each site that accepts Markitplace checkouts, and replicate if your instance asks you to.

## 4. Activate the code version

1. Business Manager → **Administration → Site Development → Code Deployment**.
2. Activate the version you uploaded into. Activate an already-active version again so the server reloads cartridges.
3. Wait 10–30 seconds.

Activate a new version only after SFRA and your custom cartridges are in that same version.

## 5. Smoke test

Use the classic controller URL. Replace `{host}`, `{siteId}`, and `{locale}` (`default` or `en_US`).

```text
https://{host}/on/demandware.store/Sites-{siteId}-Site/{locale}/Markitplace-Checkout?items={productId}:1&mid=test-123
```

Expected: redirect to the SFRA cart with that product in the basket.

Do not use `https://{host}/s/{siteId}/Markitplace-Checkout` unless you add a Business Manager SEO alias for it. Without the alias, SFCC returns `Pipeline not found (RedirectURL)`.

Query parameters:

| Param | Required | Example |
| --- | --- | --- |
| `items` | yes | `701642854784M:1` or `pid1:1,pid2:2` |
| `mid` | yes | Correlation id from Markitplace |
| `coupon` | no | `SAVE10` |

Invalid coupons are logged and ignored. Products still go to the cart. Existing cart lines are cleared so the redirect is deterministic.

## Purchase notification

When an order has `order.custom.markitplaceId`, the cartridge POSTs JSON to `/checkout/purchase` on each API URL:

```json
{
  "storeDomain": "https://{storefront-https-host}",
  "externalCartId": "<markitplaceId>",
  "purchasedProducts": [
    { "sku": "701642854784M", "price": 19.99, "quantity": 1 }
  ]
}
```

`storeDomain` comes from the site HTTPS host and must match the storefront domain you gave Markitplace. The payload is the store domain, the correlation id, and line items (SKU, unit price, quantity). It is signed when the secret is set. Orders without `markitplaceId` are skipped. HTTP errors are logged and do not block checkout.

Hooks:

| Extension point | Export | When |
| --- | --- | --- |
| `app.order.created` | `created` | SFRA place-order, via the `checkoutHelpers` override |
| `dw.ocapi.shop.order.afterPOST` | `afterPOST` | OCAPI / SCAPI order create |

If callouts fail on certificates, import the Markitplace API certificate in Business Manager → **Administration → Operations → Private Keys and Certificates**.

After a test order, open it in Business Manager (**Merchant Tools → Ordering → Orders**) and confirm **Markitplace Id** is set. Logs use the `markitplace` / `MarkitplacePurchase` category.

## Returns

### Create the job

1. Open `metadata/jobs.xml` and replace `RefArch` with your site ID.
2. Business Manager → **Administration → Operations → Import & Export** → upload and import it under **Jobs**.
3. **Administration → Operations → Jobs → Markitplace-SendReturns → Schedule and History**: run it every 15 minutes and enable it.

You can also create the job by hand: add the step `custom.MarkitplaceSendReturns` with your site as the scope. If the step is not listed, activate the code version again.

### Report a return

- **Some units:** open the order → **Attributes** → set **Markitplace Returns** to the **total** returned so far, for example `701642854784M:1`. If a second unit comes back later, change it to `701642854784M:2`. Separate products with commas. Your order system can fill in the same attribute, `c_markitplaceReturns`.
- **The whole order:** set the order status to **Cancelled**. Nothing else is needed.

Use the product ID shown in the order. Lowering the total does not undo a return that was already sent.

The job looks at orders modified in the last 7 days (`DaysBack`). It ends in error if something could not be sent, including when no API knows the checkout. The next runs try again for 30 days. Details are in the `markitplace` / `MarkitplaceReturns` log.

### Report returns from an external order system

If returns are managed outside B2C Commerce, that system can call the API directly:

```text
POST https://apiv2.markit.place/checkout/refund
Content-Type: application/json
X-Markitplace-Signature: t=<unix seconds>,v1=<signature>
```

```json
{
  "storeDomain": "https://{storefront-https-host}",
  "externalCartId": "<markitplaceId of the order>",
  "externalRefundId": "<unique id of the return>",
  "refundedProducts": [{ "sku": "701642854784M", "quantity": 1 }]
}
```

The signature is the hexadecimal HMAC-SHA256 of `<t>.<body>` with the secret. It expires after 5 minutes, so sign each attempt again.

| Response | Meaning |
| --- | --- |
| `200` | Accepted, or already received with the same `externalRefundId` |
| `400` | Invalid request. Do not retry |
| `401` | Wrong signature, secret or store domain |
| `404` | Checkout not found |
| `409` | The purchase is not recorded yet. Try again later |

**Use the job or direct calls, not both.** Their return ids are different, so the same unit could be counted twice. If you use direct calls, do not schedule the job.

## If the storefront shows “Pipeline not found”

`Pipeline not found (Cart|Checkout)` means the active code version does not contain SFRA controllers.

1. Business Manager → **Administration → Site Development → Code Deployment**.
2. Open the **Active** version.
3. Confirm `app_storefront_base`, `modules`, and `int_markitplace` are all present.
4. If only `int_markitplace` is there, activate the previous SFRA code version and upload this cartridge into that version.
5. Confirm the site cartridge path still lists `int_markitplace` before `app_storefront_base`.

These storefront URLs should load before you retest checkout:

```text
https://{host}/on/demandware.store/Sites-{siteId}-Site/{locale}/Home-Show
https://{host}/on/demandware.store/Sites-{siteId}-Site/{locale}/Cart-Show
https://{host}/s/{siteId}/
https://{host}/s/{siteId}/cart
```

## Support

Send your Markitplace contact:

1. The exact URL you tested
2. The storefront or HTTP error text
3. SFCC log lines for `markitplace`, `MarkitplaceCheckout`, `MarkitplacePurchase`, or `MarkitplaceReturns`
4. The active code version contents and the site cartridge path
