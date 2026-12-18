const { rateLimit: expressRateLimit } = require('express-rate-limit');

const rateLimit = (options) => expressRateLimit(options);

module.exports = rateLimit;
