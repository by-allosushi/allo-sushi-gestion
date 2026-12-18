'use strict';
const { EventEmitter } = require('events');
exports.os = { tmpdir:()=>'/tmp', networkInterfaces:()=>({}), hostname:()=>'demo', platform:()=>'browser' };
exports.net = { createConnection(){ const e = new EventEmitter(); e.setTimeout = ()=>{}; e.write = ()=>{}; e.end = ()=>{}; e.destroy = ()=>{}; setTimeout(()=>e.emit('error', new Error('Démo : pas d\'imprimante')), 10); return e; } };
exports.child_process = { execFile(cmd, args, opts, cb){ cb = typeof opts === 'function' ? opts : cb; setTimeout(()=>cb && cb(new Error('Démo')), 0); return { on(){} }; } };
exports.http = { createServer(h){ globalThis.__demoHandler = h; return { listen(port, host, cb){ setTimeout(cb, 0); }, once(){}, off(){}, close(){}, on(){} }; } };
