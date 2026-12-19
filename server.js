const express = require('express');
const { shopApp, adminApp, startLocalServers } = require('./HTML/server');

const portalMode = String(process.env.PORTAL_MODE || 'shop').trim().toLowerCase();
const app = portalMode === 'admin' ? adminApp : shopApp;

// Expose framework marker cleanly for Express detection while exporting the active portal app
app.locals.express = express;

if (require.main === module && !process.env.VERCEL) {
    startLocalServers();
}

module.exports = app;
