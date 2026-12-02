import { createController } from './controller.mjs';
import { createNativeBridge, attachLifecycle } from './native-bridge.mjs';

const bridge = createNativeBridge(chrome, createController(chrome));
attachLifecycle(chrome, bridge);
