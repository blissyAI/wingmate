'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set(['audio:mic', 'audio:system', 'audio:level', 'audio:error']);
const INVOKE = new Set(['wm:snapshot', 'wm:voices', 'wm:settings', 'wm:action']);
const LISTEN = new Set([
  'audio:config',
  'bubble:update',
  'bubble:level',
  'bubble:side',
  'wm:snapshot',
  'wm:state',
  'wm:log',
  'wm:line',
  'wm:hint',
  'wm:health',
  'wm:act-step',
  'wm:act-confirm-request',
  'wm:act-confirm-resolved',
]);

contextBridge.exposeInMainWorld('wm', {
  send(channel, payload) {
    if (SEND.has(channel)) ipcRenderer.send(channel, payload);
  },
  invoke(channel, payload) {
    if (!INVOKE.has(channel)) return Promise.reject(new Error(`blocked channel ${channel}`));
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel, cb) {
    if (!LISTEN.has(channel)) return () => {};
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
});
