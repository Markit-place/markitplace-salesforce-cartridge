'use strict';

/**
 * Works out which units of an order still have to be reported as returned.
 * Totals are written as "<productId>:<quantity>", separated by commas or new
 * lines, for example "701642854784M:1,701642853695M:2".
 */

/**
 * @param {string|null} text
 * @returns {{totals: Object, invalid: Array<string>}}
 */
function parseTotals(text) {
    var totals = {};
    var invalid = [];
    String(text || '')
        .split(/[,;\n]/)
        .forEach(function (entry) {
            var value = entry.trim();
            if (!value) {
                return;
            }
            var separator = value.lastIndexOf(':');
            var sku = value.slice(0, separator).trim();
            var quantity = value.slice(separator + 1).trim();
            if (separator < 1 || !sku || !/^\d+$/.test(quantity)) {
                invalid.push(value);
                return;
            }
            totals[sku] = (totals[sku] || 0) + parseInt(quantity, 10);
        });
    return { totals: totals, invalid: invalid };
}

/**
 * @param {Object} totals
 * @returns {string}
 */
function formatTotals(totals) {
    return Object.keys(totals)
        .map(function (sku) {
            return sku + ':' + totals[sku];
        })
        .join(',');
}

/**
 * Every unit has a fixed number, so sending it again never counts it twice.
 * @param {Object} ordered Units ordered by product
 * @param {string|null} returnedText Total returned so far
 * @param {boolean} isCancelled Whether every unit counts as returned
 * @param {string|null} sentText Total already reported
 * @returns {{units: Array<{sku: string, unit: number}>, sent: Object, invalid: Array<string>}}
 */
function getPendingUnits(ordered, returnedText, isCancelled, sentText) {
    var returned = parseTotals(returnedText);
    var sent = parseTotals(sentText).totals;
    var invalid = returned.invalid;
    var units = [];

    Object.keys(returned.totals).forEach(function (sku) {
        if (!ordered[sku]) {
            invalid.push(sku + ' is not in the order');
        } else if (returned.totals[sku] > ordered[sku]) {
            invalid.push(sku + ' has only ' + ordered[sku] + ' unit(s)');
        }
    });
    Object.keys(ordered).forEach(function (sku) {
        var total = isCancelled
            ? ordered[sku]
            : Math.min(returned.totals[sku] || 0, ordered[sku]);
        for (var unit = (sent[sku] || 0) + 1; unit <= total; unit += 1) {
            units.push({ sku: sku, unit: unit });
        }
    });
    return { units: units, sent: sent, invalid: invalid };
}

module.exports = {
    formatTotals: formatTotals,
    getPendingUnits: getPendingUnits
};
