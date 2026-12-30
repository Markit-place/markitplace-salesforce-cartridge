'use strict';

/**
 * Signed requests to the Markitplace API, shared by the purchase hook and the
 * returns job.
 */

var HTTPClient = require('dw/net/HTTPClient');
var Mac = require('dw/crypto/Mac');
var Encoding = require('dw/crypto/Encoding');
var Logger = require('dw/system/Logger');
var Site = require('dw/system/Site');

var log = Logger.getLogger('markitplace', 'MarkitplaceApi');

var DEFAULT_API_URL = 'https://apiv2.markit.place';
var HTTP_TIMEOUT_MS = 10000;

/**
 * @param {string} id
 * @returns {string}
 */
function getPreference(id) {
    var value = Site.getCurrent().getCustomPreferenceValue(id);
    return value ? String(value).trim() : '';
}

/**
 * Site preference markitplaceApiUrls: HTTPS URLs separated by commas, spaces
 * or new lines. Production is used only when it is empty, so a mistyped staging
 * URL never sends its orders to production.
 * @returns {Array<string>}
 */
function getApiUrls() {
    var value = getPreference('markitplaceApiUrls');
    if (!value) {
        return [DEFAULT_API_URL];
    }
    return value
        .split(/[\s,]+/)
        .filter(function (url) {
            var isValid = /^https:\/\/[^/]/.test(url);
            if (url && !isValid) {
                log.error('Ignored API URL {0}: it must start with https://', url);
            }
            return isValid;
        })
        .map(function (url) {
            return url.replace(/\/+$/, '');
        });
}

/**
 * @returns {string}
 */
function getSecret() {
    return getPreference('markitplaceSecret');
}

/**
 * @returns {string}
 */
function getStoreDomain() {
    var site = Site.getCurrent();
    return 'https://' + (site.getHttpsHostName() || site.getHttpHostName());
}

/**
 * @param {string} body
 * @param {string} secret
 * @returns {string}
 */
function sign(body, secret) {
    var time = Math.floor(Date.now() / 1000);
    var hash = new Mac(Mac.HMAC_SHA_256).digest(time + '.' + body, secret);
    return 't=' + time + ',v1=' + Encoding.toHex(hash);
}

/**
 * Signed when the secret is configured. Throws if the API is unreachable.
 * @param {string} url
 * @param {string} body
 * @returns {{status: number, text: string}}
 */
function post(url, body) {
    var secret = getSecret();
    var client = new HTTPClient();
    client.setTimeout(HTTP_TIMEOUT_MS);
    client.open('POST', url);
    client.setRequestHeader('Content-Type', 'application/json');
    if (secret) {
        client.setRequestHeader('X-Markitplace-Signature', sign(body, secret));
    }
    client.send(body, 'UTF-8');
    return {
        status: client.statusCode,
        text: client.text || client.errorText || ''
    };
}

module.exports = {
    getApiUrls: getApiUrls,
    getSecret: getSecret,
    getStoreDomain: getStoreDomain,
    post: post
};
