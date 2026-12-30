'use strict';

/**
 * Job step custom.MarkitplaceSendReturns: reports returned and cancelled units
 * of Markitplace orders, so their commissions can be taken back.
 */

var Order = require('dw/order/Order');
var OrderMgr = require('dw/order/OrderMgr');
var Logger = require('dw/system/Logger');
var Status = require('dw/system/Status');
var Transaction = require('dw/system/Transaction');

var api = require('~/cartridge/scripts/markitplace/api');
var returns = require('~/cartridge/scripts/markitplace/returns');

var log = Logger.getLogger('markitplace', 'MarkitplaceReturns');

var DAY_MS = 24 * 60 * 60 * 1000;

// How long an order with unsent returns is retried, even if it does not change.
var RETRY_DAYS = 30;

/**
 * @param {dw.order.Order} order
 * @returns {Object} Units ordered by product
 */
function getOrderedUnits(order) {
    var ordered = {};
    order.getProductLineItems().toArray().forEach(function (pli) {
        // Purchases are reported without the parts of a bundle.
        if (pli.bundledProductLineItem) {
            return;
        }
        var sku = pli.getProductID();
        ordered[sku] = (ordered[sku] || 0) + pli.getQuantityValue();
    });
    return ordered;
}

/**
 * @param {dw.order.Order} order
 * @param {{sku: string, unit: number}} item
 * @returns {boolean} Whether one API accepted it and the others, if any, do not
 *     know the checkout
 */
function sendUnit(order, item) {
    var refundId = [order.getOrderNo(), item.sku, item.unit].join(':');
    var body = JSON.stringify({
        storeDomain: api.getStoreDomain(),
        externalCartId: String(order.custom.markitplaceId),
        externalRefundId: refundId,
        refundedProducts: [{ sku: item.sku, quantity: 1 }]
    });

    var statuses = api.getApiUrls().map(function (url) {
        try {
            var response = api.post(url + '/checkout/refund', body);
            log[response.status === 200 ? 'info' : 'error'](
                'Markitplace return {0} url={1} status={2} body={3}',
                refundId,
                url,
                String(response.status),
                response.text
            );
            return response.status;
        } catch (e) {
            log.error(
                'ERROR sending return {0} to {1}: {2}',
                refundId,
                url,
                e.message || e
            );
            return 0;
        }
    });
    return statuses.indexOf(200) !== -1 && statuses.every(function (status) {
        return status === 200 || status === 404;
    });
}

/**
 * Saves what was sent, and since when the order has returns that could not be.
 * @param {dw.order.Order} order
 * @param {Object} sentTotals
 * @param {number} sentUnits Units sent in this run
 * @param {boolean} isFailing
 */
function saveProgress(order, sentTotals, sentUnits, isFailing) {
    var wasFailing = !!order.custom.markitplaceReturnsFailingSince;
    if (!sentUnits && isFailing === wasFailing) {
        return;
    }
    Transaction.wrap(function () {
        if (sentUnits) {
            order.custom.markitplaceReturnsSent = returns.formatTotals(sentTotals);
        }
        if (isFailing !== wasFailing) {
            order.custom.markitplaceReturnsFailingSince = isFailing ? new Date() : null;
        }
    });
}

/**
 * @param {dw.order.Order} order
 * @returns {{sent: number, problems: number}}
 */
function processOrder(order) {
    var pending = returns.getPendingUnits(
        getOrderedUnits(order),
        order.custom.markitplaceReturns,
        order.getStatus().getValue() === Order.ORDER_STATUS_CANCELLED,
        order.custom.markitplaceReturnsSent
    );
    var result = { sent: 0, problems: pending.invalid.length };
    var failed = {};

    pending.invalid.forEach(function (problem) {
        log.error(
            'Order {0} has an invalid value in markitplaceReturns: {1}',
            order.getOrderNo(),
            problem
        );
    });
    if (pending.units.length && !api.getSecret()) {
        log.error('Set the Markitplace secret in the site preferences to send returns');
        result.problems += 1;
        saveProgress(order, pending.sent, 0, true);
        return result;
    }

    pending.units.forEach(function (item) {
        // Units are counted in order, so stop at the first one that fails.
        if (failed[item.sku]) {
            return;
        }
        if (sendUnit(order, item)) {
            pending.sent[item.sku] = item.unit;
            result.sent += 1;
        } else {
            failed[item.sku] = true;
            result.problems += 1;
        }
    });

    saveProgress(order, pending.sent, result.sent, result.sent < pending.units.length);
    return result;
}

/**
 * @param {{DaysBack: number}} parameters
 * @returns {dw.system.Status}
 */
exports.execute = function (parameters) {
    var days = Number(parameters && parameters.DaysBack) || 7;
    var since = new Date(Date.now() - days * DAY_MS);
    var failingSince = new Date(Date.now() - RETRY_DAYS * DAY_MS);
    var sent = 0;
    var problems = 0;

    OrderMgr.processOrders(
        function (order) {
            // processOrders hides errors, so count them here.
            try {
                var result = processOrder(order);
                sent += result.sent;
                problems += result.problems;
            } catch (e) {
                problems += 1;
                log.error(
                    'ERROR processing returns of order {0}: {1}',
                    order.getOrderNo(),
                    e.message || e
                );
            }
        },
        'custom.markitplaceId != NULL AND (lastModified >= {0} OR custom.markitplaceReturnsFailingSince >= {1})',
        since,
        failingSince
    );

    var message = sent + ' returned unit(s) sent, ' + problems + ' problem(s)';
    log.info(message);
    return problems
        ? new Status(Status.ERROR, 'ERROR', message + '. See the markitplace log.')
        : new Status(Status.OK, 'OK', message);
};
