'use strict';

/**
 * Notify Markitplace when an order is placed from a Markitplace checkout.
 *
 * Sent to every API in the markitplaceApiUrls site preference. An API that did
 * not create the checkout answers "not found".
 *
 * Registered for:
 * - app.order.created (SFRA storefront — primary Markitplace path)
 * - dw.ocapi.shop.order.afterPOST (OCAPI / SCAPI order create)
 */

var Logger = require('dw/system/Logger');
var Status = require('dw/system/Status');

var api = require('~/cartridge/scripts/markitplace/api');

var log = Logger.getLogger('markitplace', 'MarkitplacePurchase');

/**
 * @param {dw.order.Order} order
 * @returns {string|null}
 */
function getMarkitplaceId(order) {
    if (!order || !order.custom) {
        return null;
    }
    var mid = order.custom.markitplaceId;
    if (!mid) {
        return null;
    }
    return String(mid);
}

/**
 * @param {dw.order.Order} order
 * @returns {Array<{sku: string, price: number, quantity: number}>}
 */
function buildPurchasedProducts(order) {
    var products = [];
    var lineItems = order.getProductLineItems().toArray();

    lineItems.forEach(function (pli) {
        if (pli.bundledProductLineItem) {
            return;
        }

        var sku = pli.getProductID();
        var quantity = pli.getQuantityValue();
        var price = 0;

        if (pli.adjustedPrice && pli.adjustedPrice.available) {
            price = pli.adjustedPrice.getValue();
        } else if (pli.price && pli.price.available) {
            price = pli.price.getValue();
        }

        products.push({
            sku: sku,
            // adjustedPrice and price are for the whole line, not for one unit.
            price: quantity > 0 ? Math.round((price / quantity) * 10000) / 10000 : price,
            quantity: quantity
        });
    });

    return products;
}

/**
 * @param {string} url
 * @param {string} body
 * @param {string} orderNo
 */
function postPurchase(url, body, orderNo) {
    try {
        var response = api.post(url, body);
        var isAccepted = response.status >= 200 && response.status < 300;

        log[isAccepted ? 'info' : 'error'](
            'Markitplace purchase notify order={0} url={1} status={2} body={3}',
            orderNo,
            url,
            String(response.status),
            response.text
        );
    } catch (e) {
        log.error(
            'ERROR sending purchase to Markitplace order={0} url={1}: {2}',
            orderNo,
            url,
            e.message || e
        );
    }
}

/**
 * @param {dw.order.Order} order
 */
function notifyMarkitplace(order) {
    if (!order) {
        return;
    }

    var markitplaceId = getMarkitplaceId(order);
    if (!markitplaceId) {
        return;
    }

    var payload = {
        storeDomain: api.getStoreDomain(),
        externalCartId: markitplaceId,
        purchasedProducts: buildPurchasedProducts(order)
    };
    var body = JSON.stringify(payload);
    var orderNo = order.getOrderNo();

    log.info(
        'Notifying Markitplace purchase order={0} mid={1} products={2}',
        orderNo,
        markitplaceId,
        String(payload.purchasedProducts.length)
    );

    var urls = api.getApiUrls();
    if (!urls.length) {
        log.error('Purchase of order {0} not sent: markitplaceApiUrls has no valid URL', orderNo);
    }
    urls.forEach(function (url) {
        postPurchase(url + '/checkout/purchase', body, orderNo);
    });
}

/**
 * SFRA: HookMgr.callHook('app.order.created', 'created', order)
 * Triggered from int_markitplace checkoutHelpers.placeOrder override on older SFRA.
 * @param {dw.order.Order} order
 */
exports.created = function (order) {
    log.info(
        'app.order.created fired order={0} mid={1}',
        order ? order.getOrderNo() : '',
        order && order.custom && order.custom.markitplaceId
            ? String(order.custom.markitplaceId)
            : ''
    );
    notifyMarkitplace(order);
};

/**
 * OCAPI / SCAPI: dw.ocapi.shop.order.afterPOST
 * @param {dw.order.Order} order
 * @returns {dw.system.Status}
 */
exports.afterPOST = function (order) {
    notifyMarkitplace(order);
    return new Status(Status.OK);
};
