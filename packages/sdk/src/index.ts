/**
 * Tapsmith — Mobile app testing framework.
 *
 * Public API re-exports.
 */

// First, before any module that reads import.meta while loading: explains a
// CommonJS load without import.meta instead of crashing mid-import (PILOT-382).
import './module-format-guard.ts';

// Device
export { Device, type SwipeOptions, type AppResetOptions, type AppResetResult } from './device.ts';
export type { PushNotification } from './push.ts';

// Device management types
export type { LaunchAppOptions, OpenDeepLinkOptions, AppState, Orientation, ColorScheme, ElementInfo, ScreenshotResponse } from './grpc-client.ts';

// ElementHandle
export {
  ElementHandle,
  StrictModeViolationError,
  isStrictModeViolation,
  type FilterOptions,
  type BoundingBox,
  type LocatorOptions,
} from './element-handle.ts';
export type { LocatorScope } from './locator-scope.ts';
export type { TimeoutOptions } from './action-options.ts';
export type { SwipeDirection, DeviceKey } from './input-names.ts';
export type { Role, NativeRole } from './roles.ts';

// Assertions
export { expect, flushSoftErrors, type TapsmithAssertions, type WebViewAssertions, type GenericAssertions, type PollOptions } from './expect.ts';

// Test runner
export {
  test,
  describe,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  type TestFn,
  type DescribeFn,
  type SkipFn,
  type DescribeConfigureOptions,
  type DescribeMode,
  type TestFixtures,
  type TestResult,
  type SuiteResult,
  type TestStatus,
  type UseOptions,
} from './runner.ts';

// Fixtures
export {
  type FixtureScope,
  type FixtureDefinitions,
  type BuiltinFixtures,
} from './fixtures.ts';

// API request fixture
export { APIRequestContext, TapsmithAPIResponse, type APIRequestOptions } from './api-request.ts';

// Network interception
export {
  Route,
  TapsmithRequest,
  FetchedAPIResponse,
  type RouteContinueOptions,
  type RouteFulfillOptions,
  type NetworkResponseEventData,
} from './network.ts';

// Config
export { defineConfig, loadConfig, type TapsmithConfig, type ProjectConfig, type ScreenshotMode, type TraceMode, type TraceConfig, type AppResetMode, type AppResetScope, type EmulatorLaunchOptions, type ReducedMotion } from './config.ts';
export type { VideoMode, VideoConfig } from './video/types.ts';

// Reporters
export {
  type TapsmithReporter,
  type FullResult,
  type RunStartInfo,
  type TestStartInfo,
  type ReporterConfig,
  type ReporterDescription,
} from './reporter.ts';

// gRPC client (advanced usage)
export { TapsmithGrpcClient } from './grpc-client.ts';

// Tracing
export { Tracing, type TracingStartOptions, type TracingStopOptions } from './trace/tracing.ts';

// WebView testing
export { WebViewHandle, type WebViewRoleOptions, type WebViewLabelOptions } from './webview-handle.ts';
export { WebViewLocator } from './webview-locator.ts';

// ESLint plugin
export { default as eslintPlugin } from './eslint-plugin/index.ts';
