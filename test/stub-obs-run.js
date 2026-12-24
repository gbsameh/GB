'use strict';
// Runs the stub obs-websocket server on the default port for the page test.
const { StubObs } = require('./stub-obs');
const stub = new StubObs({ port: 4455, password: '' });
stub.start().then(() => console.log('stub obs listening on 4455')).catch((err) => console.error('stub failed', err));
setInterval(() => {}, 1 << 30);
