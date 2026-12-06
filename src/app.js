// -----------------------------------------------------------------------------
// Wiring: the SDK handlers, the monitor and the capabilities.
//
// Kept out of index.js so the tests run the very same wiring against the fake
// Gladys of the SDK (`createFakeGladys`) instead of a copy of it.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { createMonitor } from './kick/monitor.js';
import { createStateStore } from './kick/stateStore.js';
import { createKickClient } from './kick/client.js';
import { ACTIONS } from './capabilities/actions.js';
import { SCENE_ACTIONS } from './capabilities/scenes.js';
import { WIDGETS, getWidgetImage, refreshWidgets } from './capabilities/widget.js';

const logger = createLogger({ name: 'app' });

/**
 * Register every handler on `gladys` (before `connect()`).
 *
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {object} [options] injected by the tests
 * @param {ReturnType<typeof createStateStore>} [options.stateStore]
 * @param {typeof createKickClient} [options.createClient]
 * @param {() => number} [options.now]
 * @param {string} [options.timeZone]
 */
export function createApp(gladys, options = {}) {
  let config = normalizeConfig();
  const now = options.now ?? (() => Date.now());

  const nudgeWidgets = () => {
    try {
      refreshWidgets(gladys);
    } catch (err) {
      logger.debug(`requestWidgetRefresh failed: ${err.message}`);
    }
  };

  const monitor = createMonitor({
    gladys,
    stateStore: options.stateStore ?? createStateStore(),
    createClient: options.createClient ?? createKickClient,
    now,
    timeZone: options.timeZone,
    onChange: nudgeWidgets,
    // The resolution failed when the configuration was applied (Kick down at
    // boot, 429) and a later poll succeeded: the devices appear now.
    onResolved: async (devices) => {
      await gladys
        .publishDiscoveredDevices(devices)
        .catch((err) => logger.warn(`publishDiscoveredDevices failed: ${err.message}`));
      nudgeWidgets();
    },
  });

  // Apply a configuration: resolve the channels, publish them as devices,
  // read their streams, and (re)start the refresh loop.
  async function apply(rawConfig) {
    config = normalizeConfig(rawConfig);
    monitor.stop();
    try {
      const devices = await monitor.configure(config);
      await gladys.publishDiscoveredDevices(devices);
    } catch (err) {
      // The status is already reported to the Configuration screen; the
      // next save, scan or reconnection tries again.
      logger.error(`Cannot apply the configuration: ${err.message}`);
    }
    // The loop runs even after a failed resolution: its polls retry it, and a
    // transient failure must not stop the reads for good.
    await monitor.start();
    nudgeWidgets();
  }

  // --- Discovery: the user opened the Discovery tab --------------------------
  gladys.onScanRequest(async () => {
    const devices = await monitor.configure(config);
    await gladys.publishDiscoveredDevices(devices);
  });

  // --- Configuration -----------------------------------------------------------
  gladys.onConfigUpdated(async (newConfig) => {
    logger.info('Configuration updated');
    await apply(newConfig);
  });

  // --- Devices added, renamed or removed in Gladys ------------------------------
  // States published before the device existed were dropped by the core: send
  // them again (the SDK forgot them on creation). The widget shows the Gladys
  // names: refresh it on every change.
  gladys.onDeviceCreated(async () => {
    await monitor.republish();
    nudgeWidgets();
  });
  gladys.onDeviceUpdated(async () => nudgeWidgets());
  gladys.onDeviceDeleted(async () => nudgeWidgets());

  // Fallback only: the devices are published with `should_poll: false` and
  // the monitor reads Kick on its own timer.
  gladys.onPoll(async () => {
    await monitor.pollIfDue();
  });

  // --- Configuration screen buttons -------------------------------------------
  for (const [key, handler] of Object.entries(ACTIONS)) {
    gladys.onAction(key, (fields) => handler(monitor, { fields, config }));
  }

  // --- Scene actions -------------------------------------------------------------
  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(key, (fields) => handler(monitor, { fields, now }));
  }

  // --- Dashboard widget ------------------------------------------------------------
  for (const [key, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(key, (request) => widget.get(gladys, monitor, request));
    gladys.onWidgetAction(key, (actionKey, params, { settings } = {}) =>
      widget.action(monitor, { actionKey, params, settings }),
    );
  }
  gladys.onWidgetGetImage((key) => getWidgetImage(monitor, key));

  // --- Connection lifecycle --------------------------------------------------------
  // The SDK logs the WebSocket lifecycle itself; these handlers only run the
  // integration's own (re)initialization.
  gladys.on('connected', async () => {
    try {
      await apply(await gladys.getConfig());
    } catch (err) {
      logger.error(`Post-connection initialization failed: ${err.message}`);
    }
  });

  // States cannot reach a disconnected Gladys: stop reading Kick until the SDK
  // reconnects, which re-applies the configuration.
  gladys.on('disconnected', () => monitor.stop());

  return { monitor, stop: () => monitor.stop() };
}
