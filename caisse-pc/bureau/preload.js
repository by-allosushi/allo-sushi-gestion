'use strict';
/* Seule la page d'accueil (choix du mode) utilise ces fonctions ; la caisse elle-même est une page web normale. */
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bureau', {
  chercher:()=>ipcRenderer.invoke('chercher'),
  tester:(ip)=>ipcRenderer.invoke('tester', ip),
  choisir:(choix)=>ipcRenderer.invoke('choisir', choix),
  infos:()=>ipcRenderer.invoke('infos')
});
