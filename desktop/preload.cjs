'use strict';

const { contextBridge } = require('electron');

// The renderer gets a fixed runtime marker only; no Node or IPC surface is exposed.
contextBridge.exposeInMainWorld('__DD_DESKTOP__', Object.freeze({
  offline: true,
  runtime: 'electron',
}));
