'use strict';
const { contextBridge } = require('electron');
const arg = process.argv.find((a) => a.startsWith('--scorer='));
contextBridge.exposeInMainWorld('desktop', JSON.parse(atob(arg.slice('--scorer='.length))));
