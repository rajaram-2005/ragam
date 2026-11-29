import { createRequire as __a11yCreateRequire } from 'node:module';
const require = __a11yCreateRequire(import.meta.url);
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
//#region \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __esmMin = (fn, res, err) => () => {
	if (err) throw err[0];
	try {
		return fn && (res = fn(fn = 0)), res;
	} catch (e) {
		throw err = [e], e;
	}
};
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod), cb = null), mod.exports);
var __exportAll = (all, no_symbols) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!no_symbols) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return target;
};
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, { get: (a, b) => (typeof require !== "undefined" ? require : a)[b] }) : x)(function(x) {
	if (typeof require !== "undefined") return require.apply(this, arguments);
	throw Error("Calling `require` for \"" + x + "\" in an environment that doesn't expose the `require` function. See https://rolldown.rs/in-depth/bundling-cjs#require-external-modules for more details.");
});
//#endregion
//#region src/api.js
var ApiError = class extends Error {
	constructor(message, { status = 0, code = "network_error", detail = null, limitation = null, route = null } = {}) {
		super(message);
		this.name = "ApiError";
		this.status = status;
		this.code = code;
		this.detail = detail;
		this.limitation = limitation;
		this.route = route;
	}
	/** True when the failure is "this capability is not available here". */
	get unavailable() {
		return [
			"no_model_available",
			"capability_unavailable",
			"offline_capability_unavailable",
			"needs_hardware",
			"not_implemented"
		].includes(this.code);
	}
};
async function request(method, path, body, { signal } = {}) {
	let response;
	try {
		response = await fetch(path, {
			method,
			headers: body === void 0 ? {} : {
				"content-type": "application/json",
				"x-aetheris-request": "1"
			},
			body: body === void 0 ? void 0 : JSON.stringify(body),
			signal
		});
	} catch (error) {
		if (error?.name === "AbortError") throw error;
		throw new ApiError(`cannot reach the core service at ${path}: ${error?.message ?? error}`, { code: "network_error" });
	}
	const text = await response.text();
	let payload = null;
	if (text) try {
		payload = JSON.parse(text);
	} catch {
		payload = null;
	}
	if (!response.ok) throw new ApiError(payload?.message ?? `request failed with HTTP ${response.status}`, {
		status: response.status,
		code: payload?.error ?? "http_error",
		detail: payload?.details ?? null,
		limitation: payload?.limitation ?? null,
		route: payload?.route ?? null
	});
	return payload;
}
const api = {
	auth: () => request("GET", "/api/auth"),
	login: ({ email, password }) => request("POST", "/api/auth/login", {
		email,
		password
	}),
	register: ({ email, password }) => request("POST", "/api/auth/register", {
		email,
		password
	}),
	logout: () => request("POST", "/api/auth/logout", {}),
	changePassword: ({ currentPassword, newPassword }) => request("POST", "/api/auth/password", {
		currentPassword,
		newPassword
	}),
	requestPasswordReset: (email) => request("POST", "/api/auth/password-reset/request", { email }),
	confirmPasswordReset: ({ email, code, password }) => request("POST", "/api/auth/password-reset/confirm", {
		email,
		code,
		password
	}),
	provider: () => request("GET", "/api/providers"),
	catalog: () => request("GET", "/api/providers/catalog"),
	saveProvider: (kind, body) => request("PUT", `/api/providers/${encodeURIComponent(kind)}`, body),
	testProvider: (kind) => request("POST", `/api/providers/${encodeURIComponent(kind)}/test`, {}),
	startProviderAuthorization: () => request("POST", "/api/provider-auth/openrouter/start", {}),
	providerAccounts: (kind) => request("GET", `/api/providers/${encodeURIComponent(kind)}/accounts`),
	createProviderAccount: (kind, body) => request("POST", `/api/providers/${encodeURIComponent(kind)}/accounts`, body),
	providerAuthCatalog: () => request("GET", "/api/provider-auth/catalog"),
	startProviderOAuth: (providerId) => request("POST", `/api/provider-auth/${encodeURIComponent(providerId)}/start`, {}),
	providerOAuthAccounts: (providerId) => request("GET", `/api/provider-auth/${encodeURIComponent(providerId)}/accounts`),
	probeProviderOAuth: (providerId, grantId) => request("POST", `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}/probe`, {}),
	refreshProviderOAuth: (providerId, grantId) => request("POST", `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}/refresh`, {}),
	revokeProviderOAuth: (providerId, grantId) => request("DELETE", `/api/provider-auth/${encodeURIComponent(providerId)}/accounts/${encodeURIComponent(grantId)}`, {}),
	revokeEntraSessions: (grantId) => request("POST", `/api/provider-auth/microsoft-entra/accounts/${encodeURIComponent(grantId)}/revoke-all-sessions`, { confirmAllSessions: true }),
	googleAdcProbe: () => request("POST", "/api/provider-auth/google/adc", {}),
	entraAzureCliProbe: () => request("POST", "/api/provider-auth/microsoft-entra/azure-cli", {}),
	githubAppStatus: () => request("GET", "/api/provider-auth/github-app/status"),
	githubAppProbe: (installationId) => request("POST", `/api/provider-auth/github-app/installations/${encodeURIComponent(installationId)}/probe`, {}),
	githubAppRevokeTokens: (installationId) => request("POST", `/api/provider-auth/github-app/installations/${encodeURIComponent(installationId)}/revoke-tokens`, { confirmInstallationTokenRevocation: true }),
	verifyProviderInference: (kind, body) => request("POST", `/api/providers/${encodeURIComponent(kind)}/verify-inference`, body),
	providerHardware: (kind) => request("GET", `/api/providers/${encodeURIComponent(kind)}/hardware`),
	removeProvider: (kind) => request("DELETE", `/api/providers/${encodeURIComponent(kind)}`, {}),
	activateProvider: (id, modality) => request("PUT", "/api/providers/active", {
		id,
		...modality ? { modality } : {}
	}),
	klyvaron: () => request("GET", "/api/klyvaron"),
	klyvaronProcessor: () => request("GET", "/api/klyvaron/processor"),
	processKlyvaron: (body, options) => request("POST", "/api/klyvaron/process", body, options),
	selectModel: (model) => request("PUT", "/api/models/selection", { model }),
	modelCatalog: (q = "") => request("GET", `/api/models/catalog?q=${encodeURIComponent(q)}`),
	refreshCatalog: (sourceId, authorizeNetwork = false) => request("POST", "/api/models/catalog/refresh", {
		sourceId,
		authorizeNetwork
	}),
	get: (path, options) => request("GET", path, void 0, options),
	post: (path, body, options) => request("POST", path, body ?? {}, options),
	patch: (path, body, options) => request("PATCH", path, body ?? {}, options),
	del: (path, body, options) => request("DELETE", path, body ?? {}, options),
	health: () => request("GET", "/api/health"),
	ready: () => request("GET", "/api/ready"),
	config: () => request("GET", "/api/config"),
	hardware: () => request("GET", "/api/hardware"),
	models: (readyOnly = false) => request("GET", `/api/models${readyOnly ? "?ready=true" : ""}`),
	probeModels: () => request("POST", "/api/models/probe", {}),
	events: () => request("GET", "/api/events"),
	audit: (limit = 50) => request("GET", `/api/audit?limit=${limit}`),
	usage: () => request("GET", "/api/usage"),
	usageEvents: () => request("GET", "/api/usage/events"),
	apiKeys: () => request("GET", "/api/api-keys"),
	createApiKey: (body) => request("POST", "/api/api-keys", body),
	revokeApiKey: (id) => request("DELETE", `/api/api-keys/${encodeURIComponent(id)}`, {}),
	renderStoryboard: (body) => request("POST", "/api/video/storyboard", body),
	automation: () => request("GET", "/api/automation"),
	createAutomation: (body) => request("POST", "/api/automation", body),
	automationWorkflow: (id) => request("GET", `/api/automation/${encodeURIComponent(id)}`),
	planAutomation: (id) => request("POST", `/api/automation/${encodeURIComponent(id)}/plan`, {}),
	runAutomation: (id, context) => request("POST", `/api/automation/${encodeURIComponent(id)}/run`, { context: context ?? {} }),
	deleteAutomation: (id) => request("DELETE", `/api/automation/${encodeURIComponent(id)}`, {}),
	orchestrationPlan: (body, options) => request("POST", "/api/orchestration/plan", body, options),
	orchestrationExecute: (body, options) => request("POST", "/api/orchestration/execute", body, options),
	chat: (body, options) => request("POST", "/api/chat", body, options),
	knowledgeSearch: (body) => request("POST", "/api/knowledge/search", body),
	knowledgeIngest: (body) => request("POST", "/api/knowledge/ingest", body),
	knowledgeStats: () => request("GET", "/api/knowledge/stats"),
	knowledgeDocuments: () => request("GET", "/api/knowledge/documents"),
	knowledgeReindex: () => request("POST", "/api/knowledge/reindex", {}),
	memory: () => request("GET", "/api/memory"),
	remember: (body) => request("POST", "/api/memory", body),
	updateMemory: (id, body) => request("PATCH", `/api/memory/${encodeURIComponent(id)}`, body),
	forgetMemory: (id, reason) => request("DELETE", `/api/memory/${encodeURIComponent(id)}`, { reason: reason ?? null }),
	forgetAllMemory: () => request("DELETE", "/api/memory/forget-all", {}),
	searchMemory: (query) => request("GET", `/api/memory/search?q=${encodeURIComponent(query)}`),
	exportMemory: () => request("GET", "/api/memory/export"),
	proposeMemory: (body) => request("POST", "/api/memory/candidates", body),
	decideMemory: (id, approve) => request("POST", `/api/memory/candidates/${encodeURIComponent(id)}/decide`, { approve }),
	sessions: () => request("GET", "/api/sessions"),
	startSession: (title, options) => request("POST", "/api/sessions", { title: title ?? null }, options),
	session: (id) => request("GET", `/api/sessions/${encodeURIComponent(id)}`),
	deleteSession: (id) => request("DELETE", `/api/sessions/${encodeURIComponent(id)}`, {}),
	recall: (query) => request("GET", `/api/sessions/recall?q=${encodeURIComponent(query)}`),
	tasks: (limit = 25) => request("GET", `/api/tasks?limit=${limit}`),
	task: (id) => request("GET", `/api/tasks/${encodeURIComponent(id)}`),
	createTask: (body) => request("POST", "/api/tasks", body),
	pauseTask: (id, reason) => request("POST", `/api/tasks/${encodeURIComponent(id)}/pause`, { reason }),
	resumeTask: (id) => request("POST", `/api/tasks/${encodeURIComponent(id)}/resume`, {}),
	cancelTask: (id, reason) => request("POST", `/api/tasks/${encodeURIComponent(id)}/cancel`, { reason }),
	approveTask: (id, body) => request("POST", `/api/tasks/${encodeURIComponent(id)}/approve`, body),
	generateImage: (body) => request("POST", "/api/image/generate", body),
	editImage: (body) => request("POST", "/api/image/edit", body),
	understandImage: (body) => request("POST", "/api/image/understand", body),
	imageJobs: () => request("GET", "/api/image/jobs"),
	imageJob: (id) => request("GET", `/api/image/jobs/${encodeURIComponent(id)}`),
	deleteImageJob: (id) => request("DELETE", `/api/image/jobs/${encodeURIComponent(id)}`, {}),
	generateVideo: (body) => request("POST", "/api/video/generate", body),
	understandVideo: (body) => request("POST", "/api/video/understand", body),
	videoJobs: () => request("GET", "/api/video/jobs"),
	videoJob: (id) => request("GET", `/api/video/jobs/${encodeURIComponent(id)}`),
	deleteVideoJob: (id) => request("DELETE", `/api/video/jobs/${encodeURIComponent(id)}`, {}),
	synthesizeVoice: (body) => request("POST", "/api/voice/synthesize", body),
	transcribeVoice: (body) => request("POST", "/api/voice/transcribe", body),
	cancelMediaJob: (jobId) => request("POST", `/api/media/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
	cancelVideoJob: (jobId) => request("POST", `/api/video/jobs/${encodeURIComponent(jobId)}/cancel`, {}),
	artifactUrl: (jobId) => `/api/image/jobs/${encodeURIComponent(jobId)}/content`,
	imageArtifactUrl: (jobId) => `/api/image/jobs/${encodeURIComponent(jobId)}/content`,
	videoArtifactUrl: (jobId) => `/api/video/jobs/${encodeURIComponent(jobId)}/content`,
	mediaArtifactUrl: (jobId) => `/api/media/jobs/${encodeURIComponent(jobId)}/content`,
	mediaJobs: (limit = 25) => request("GET", `/api/media/jobs?limit=${limit}`),
	styles: () => request("GET", "/api/styles"),
	setStyle: (style) => request("PUT", "/api/styles", { style }),
	skills: () => request("GET", "/api/skills"),
	skill: (name) => request("GET", `/api/skills/${encodeURIComponent(name)}`),
	installSkill: (body) => request("POST", "/api/skills", body),
	validateSkill: (name) => request("POST", `/api/skills/${encodeURIComponent(name)}/validate`, {}),
	setSkill: (name, body) => request("PATCH", `/api/skills/${encodeURIComponent(name)}`, body),
	rollbackSkill: (name, version) => request("POST", `/api/skills/${encodeURIComponent(name)}/rollback`, { version }),
	deleteSkill: (name) => request("DELETE", `/api/skills/${encodeURIComponent(name)}`, {}),
	measureSkill: (name, body) => request("POST", `/api/skills/${encodeURIComponent(name)}/measure`, body),
	plugins: (state) => request("GET", `/api/plugins${state ? `?state=${encodeURIComponent(state)}` : ""}`),
	pluginCapabilities: () => request("GET", "/api/plugins/capabilities"),
	pluginMarketplace: (query = "", protocol = "") => request("GET", `/api/plugins/marketplace?${new URLSearchParams({
		query,
		protocol
	}.filter(([, v]) => v))}`),
	pluginMarketplaceOffer: (id) => request("GET", `/api/plugins/marketplace/${encodeURIComponent(id)}`),
	installMarketplacePlugin: (id) => request("POST", `/api/plugins/marketplace/${encodeURIComponent(id)}/install`, {}),
	trustedKeys: () => request("GET", "/api/plugins/trust"),
	trustKey: (body) => request("POST", "/api/plugins/trust", body),
	untrustKey: (keyId) => request("DELETE", `/api/plugins/trust/${encodeURIComponent(keyId)}`, {}),
	validateManifest: (manifest) => request("POST", "/api/plugins/validate", manifest),
	connectPluginServer: (body) => request("POST", "/api/plugins/connect", body),
	installPlugin: (manifest) => request("POST", "/api/plugins/install", manifest),
	pluginPreflight: (id, capability, body = {}) => request("POST", `/api/plugins/${encodeURIComponent(id)}/preflight`, {
		capability,
		...body
	}),
	pluginInvoke: (id, capability, input = {}, body = {}) => request("POST", `/api/plugins/${encodeURIComponent(id)}/invoke`, {
		capability,
		input,
		...body
	}),
	setPluginState: (id, action) => request("POST", `/api/plugins/${encodeURIComponent(id)}/${action}`, {}),
	mcpServers: () => request("GET", "/api/mcp/servers"),
	connectMcpServer: (body) => request("POST", "/api/mcp/servers/connect", body),
	disconnectMcpServer: (server) => request("DELETE", `/api/mcp/servers/${encodeURIComponent(server)}`, {}),
	mcpTools: (params = {}) => {
		const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
		return request("GET", `/api/mcp/tools${query.toString() ? `?${query}` : ""}`);
	},
	mcpResources: () => request("GET", "/api/mcp/resources"),
	mcpPrompts: () => request("GET", "/api/mcp/prompts"),
	mcpPreflight: (server, tool, body = {}) => request("POST", "/api/mcp/preflight", {
		server,
		tool,
		...body
	}),
	mcpCall: (server, tool, args = {}, body = {}) => request("POST", "/api/mcp/call", {
		server,
		tool,
		arguments: args,
		...body
	}),
	mcpToggle: (server, enabled) => request("POST", `/api/mcp/servers/${encodeURIComponent(server)}/toggle`, { enabled })
};
//#endregion
//#region src/format.js
/**
* Map a status string reported by the backend onto a display tone.
*
* The tone is derived from the server's own vocabulary, never from a guess: an
* unrecognised status returns undefined so the chip renders neutral rather than
* green-by-default.
*/
function toneFor(status) {
	const value = String(status ?? "").toLowerCase();
	if ([
		"ready",
		"ok",
		"enabled",
		"succeeded",
		"passed",
		"released",
		"accepted",
		"online",
		"verified",
		"complete"
	].includes(value)) return "ok";
	if ([
		"degraded",
		"warn",
		"partial",
		"awaiting_approval",
		"paused",
		"unverified",
		"simulated",
		"needs_hardware",
		"limited",
		"retrying",
		"planned_only"
	].includes(value)) return "warn";
	if ([
		"failed",
		"error",
		"blocked",
		"cancelled",
		"timed_out",
		"rejected",
		"offline",
		"unreachable",
		"disabled",
		"denied",
		"budget_exceeded",
		"uninstalled"
	].includes(value)) return "bad";
	if ([
		"running",
		"pending",
		"queued",
		"probing",
		"installed"
	].includes(value)) return "info";
}
//#endregion
//#region node_modules/react/cjs/react-jsx-runtime.development.js
/**
* @license React
* react-jsx-runtime.development.js
*
* Copyright (c) Facebook, Inc. and its affiliates.
*
* This source code is licensed under the MIT license found in the
* LICENSE file in the root directory of this source tree.
*/
var require_react_jsx_runtime_development = /* @__PURE__ */ __commonJSMin(((exports) => {
	(function() {
		"use strict";
		var React = __require("react");
		var REACT_ELEMENT_TYPE = Symbol.for("react.element");
		var REACT_PORTAL_TYPE = Symbol.for("react.portal");
		var REACT_FRAGMENT_TYPE = Symbol.for("react.fragment");
		var REACT_STRICT_MODE_TYPE = Symbol.for("react.strict_mode");
		var REACT_PROFILER_TYPE = Symbol.for("react.profiler");
		var REACT_PROVIDER_TYPE = Symbol.for("react.provider");
		var REACT_CONTEXT_TYPE = Symbol.for("react.context");
		var REACT_FORWARD_REF_TYPE = Symbol.for("react.forward_ref");
		var REACT_SUSPENSE_TYPE = Symbol.for("react.suspense");
		var REACT_SUSPENSE_LIST_TYPE = Symbol.for("react.suspense_list");
		var REACT_MEMO_TYPE = Symbol.for("react.memo");
		var REACT_LAZY_TYPE = Symbol.for("react.lazy");
		var REACT_OFFSCREEN_TYPE = Symbol.for("react.offscreen");
		var MAYBE_ITERATOR_SYMBOL = Symbol.iterator;
		var FAUX_ITERATOR_SYMBOL = "@@iterator";
		function getIteratorFn(maybeIterable) {
			if (maybeIterable === null || typeof maybeIterable !== "object") return null;
			var maybeIterator = MAYBE_ITERATOR_SYMBOL && maybeIterable[MAYBE_ITERATOR_SYMBOL] || maybeIterable[FAUX_ITERATOR_SYMBOL];
			if (typeof maybeIterator === "function") return maybeIterator;
			return null;
		}
		var ReactSharedInternals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
		function error(format) {
			for (var _len2 = arguments.length, args = new Array(_len2 > 1 ? _len2 - 1 : 0), _key2 = 1; _key2 < _len2; _key2++) args[_key2 - 1] = arguments[_key2];
			printWarning("error", format, args);
		}
		function printWarning(level, format, args) {
			var stack = ReactSharedInternals.ReactDebugCurrentFrame.getStackAddendum();
			if (stack !== "") {
				format += "%s";
				args = args.concat([stack]);
			}
			var argsWithFormat = args.map(function(item) {
				return String(item);
			});
			argsWithFormat.unshift("Warning: " + format);
			Function.prototype.apply.call(console[level], console, argsWithFormat);
		}
		var enableScopeAPI = false;
		var enableCacheElement = false;
		var enableTransitionTracing = false;
		var enableLegacyHidden = false;
		var enableDebugTracing = false;
		var REACT_MODULE_REFERENCE = Symbol.for("react.module.reference");
		function isValidElementType(type) {
			if (typeof type === "string" || typeof type === "function") return true;
			if (type === REACT_FRAGMENT_TYPE || type === REACT_PROFILER_TYPE || enableDebugTracing || type === REACT_STRICT_MODE_TYPE || type === REACT_SUSPENSE_TYPE || type === REACT_SUSPENSE_LIST_TYPE || enableLegacyHidden || type === REACT_OFFSCREEN_TYPE || enableScopeAPI || enableCacheElement || enableTransitionTracing) return true;
			if (typeof type === "object" && type !== null) {
				if (type.$$typeof === REACT_LAZY_TYPE || type.$$typeof === REACT_MEMO_TYPE || type.$$typeof === REACT_PROVIDER_TYPE || type.$$typeof === REACT_CONTEXT_TYPE || type.$$typeof === REACT_FORWARD_REF_TYPE || type.$$typeof === REACT_MODULE_REFERENCE || type.getModuleId !== void 0) return true;
			}
			return false;
		}
		function getWrappedName(outerType, innerType, wrapperName) {
			var displayName = outerType.displayName;
			if (displayName) return displayName;
			var functionName = innerType.displayName || innerType.name || "";
			return functionName !== "" ? wrapperName + "(" + functionName + ")" : wrapperName;
		}
		function getContextName(type) {
			return type.displayName || "Context";
		}
		function getComponentNameFromType(type) {
			if (type == null) return null;
			if (typeof type.tag === "number") error("Received an unexpected object in getComponentNameFromType(). This is likely a bug in React. Please file an issue.");
			if (typeof type === "function") return type.displayName || type.name || null;
			if (typeof type === "string") return type;
			switch (type) {
				case REACT_FRAGMENT_TYPE: return "Fragment";
				case REACT_PORTAL_TYPE: return "Portal";
				case REACT_PROFILER_TYPE: return "Profiler";
				case REACT_STRICT_MODE_TYPE: return "StrictMode";
				case REACT_SUSPENSE_TYPE: return "Suspense";
				case REACT_SUSPENSE_LIST_TYPE: return "SuspenseList";
			}
			if (typeof type === "object") switch (type.$$typeof) {
				case REACT_CONTEXT_TYPE: return getContextName(type) + ".Consumer";
				case REACT_PROVIDER_TYPE: return getContextName(type._context) + ".Provider";
				case REACT_FORWARD_REF_TYPE: return getWrappedName(type, type.render, "ForwardRef");
				case REACT_MEMO_TYPE:
					var outerName = type.displayName || null;
					if (outerName !== null) return outerName;
					return getComponentNameFromType(type.type) || "Memo";
				case REACT_LAZY_TYPE:
					var lazyComponent = type;
					var payload = lazyComponent._payload;
					var init = lazyComponent._init;
					try {
						return getComponentNameFromType(init(payload));
					} catch (x) {
						return null;
					}
			}
			return null;
		}
		var assign = Object.assign;
		var disabledDepth = 0;
		var prevLog;
		var prevInfo;
		var prevWarn;
		var prevError;
		var prevGroup;
		var prevGroupCollapsed;
		var prevGroupEnd;
		function disabledLog() {}
		disabledLog.__reactDisabledLog = true;
		function disableLogs() {
			if (disabledDepth === 0) {
				prevLog = console.log;
				prevInfo = console.info;
				prevWarn = console.warn;
				prevError = console.error;
				prevGroup = console.group;
				prevGroupCollapsed = console.groupCollapsed;
				prevGroupEnd = console.groupEnd;
				var props = {
					configurable: true,
					enumerable: true,
					value: disabledLog,
					writable: true
				};
				Object.defineProperties(console, {
					info: props,
					log: props,
					warn: props,
					error: props,
					group: props,
					groupCollapsed: props,
					groupEnd: props
				});
			}
			disabledDepth++;
		}
		function reenableLogs() {
			disabledDepth--;
			if (disabledDepth === 0) {
				var props = {
					configurable: true,
					enumerable: true,
					writable: true
				};
				Object.defineProperties(console, {
					log: assign({}, props, { value: prevLog }),
					info: assign({}, props, { value: prevInfo }),
					warn: assign({}, props, { value: prevWarn }),
					error: assign({}, props, { value: prevError }),
					group: assign({}, props, { value: prevGroup }),
					groupCollapsed: assign({}, props, { value: prevGroupCollapsed }),
					groupEnd: assign({}, props, { value: prevGroupEnd })
				});
			}
			if (disabledDepth < 0) error("disabledDepth fell below zero. This is a bug in React. Please file an issue.");
		}
		var ReactCurrentDispatcher = ReactSharedInternals.ReactCurrentDispatcher;
		var prefix;
		function describeBuiltInComponentFrame(name, source, ownerFn) {
			if (prefix === void 0) try {
				throw Error();
			} catch (x) {
				var match = x.stack.trim().match(/\n( *(at )?)/);
				prefix = match && match[1] || "";
			}
			return "\n" + prefix + name;
		}
		var reentry = false;
		var componentFrameCache = new (typeof WeakMap === "function" ? WeakMap : Map)();
		function describeNativeComponentFrame(fn, construct) {
			if (!fn || reentry) return "";
			var frame = componentFrameCache.get(fn);
			if (frame !== void 0) return frame;
			var control;
			reentry = true;
			var previousPrepareStackTrace = Error.prepareStackTrace;
			Error.prepareStackTrace = void 0;
			var previousDispatcher = ReactCurrentDispatcher.current;
			ReactCurrentDispatcher.current = null;
			disableLogs();
			try {
				if (construct) {
					var Fake = function() {
						throw Error();
					};
					Object.defineProperty(Fake.prototype, "props", { set: function() {
						throw Error();
					} });
					if (typeof Reflect === "object" && Reflect.construct) {
						try {
							Reflect.construct(Fake, []);
						} catch (x) {
							control = x;
						}
						Reflect.construct(fn, [], Fake);
					} else {
						try {
							Fake.call();
						} catch (x) {
							control = x;
						}
						fn.call(Fake.prototype);
					}
				} else {
					try {
						throw Error();
					} catch (x) {
						control = x;
					}
					fn();
				}
			} catch (sample) {
				if (sample && control && typeof sample.stack === "string") {
					var sampleLines = sample.stack.split("\n");
					var controlLines = control.stack.split("\n");
					var s = sampleLines.length - 1;
					var c = controlLines.length - 1;
					while (s >= 1 && c >= 0 && sampleLines[s] !== controlLines[c]) c--;
					for (; s >= 1 && c >= 0; s--, c--) if (sampleLines[s] !== controlLines[c]) {
						if (s !== 1 || c !== 1) do {
							s--;
							c--;
							if (c < 0 || sampleLines[s] !== controlLines[c]) {
								var _frame = "\n" + sampleLines[s].replace(" at new ", " at ");
								if (fn.displayName && _frame.includes("<anonymous>")) _frame = _frame.replace("<anonymous>", fn.displayName);
								if (typeof fn === "function") componentFrameCache.set(fn, _frame);
								return _frame;
							}
						} while (s >= 1 && c >= 0);
						break;
					}
				}
			} finally {
				reentry = false;
				ReactCurrentDispatcher.current = previousDispatcher;
				reenableLogs();
				Error.prepareStackTrace = previousPrepareStackTrace;
			}
			var name = fn ? fn.displayName || fn.name : "";
			var syntheticFrame = name ? describeBuiltInComponentFrame(name) : "";
			if (typeof fn === "function") componentFrameCache.set(fn, syntheticFrame);
			return syntheticFrame;
		}
		function describeFunctionComponentFrame(fn, source, ownerFn) {
			return describeNativeComponentFrame(fn, false);
		}
		function shouldConstruct(Component) {
			var prototype = Component.prototype;
			return !!(prototype && prototype.isReactComponent);
		}
		function describeUnknownElementTypeFrameInDEV(type, source, ownerFn) {
			if (type == null) return "";
			if (typeof type === "function") return describeNativeComponentFrame(type, shouldConstruct(type));
			if (typeof type === "string") return describeBuiltInComponentFrame(type);
			switch (type) {
				case REACT_SUSPENSE_TYPE: return describeBuiltInComponentFrame("Suspense");
				case REACT_SUSPENSE_LIST_TYPE: return describeBuiltInComponentFrame("SuspenseList");
			}
			if (typeof type === "object") switch (type.$$typeof) {
				case REACT_FORWARD_REF_TYPE: return describeFunctionComponentFrame(type.render);
				case REACT_MEMO_TYPE: return describeUnknownElementTypeFrameInDEV(type.type, source, ownerFn);
				case REACT_LAZY_TYPE:
					var lazyComponent = type;
					var payload = lazyComponent._payload;
					var init = lazyComponent._init;
					try {
						return describeUnknownElementTypeFrameInDEV(init(payload), source, ownerFn);
					} catch (x) {}
			}
			return "";
		}
		var hasOwnProperty = Object.prototype.hasOwnProperty;
		var loggedTypeFailures = {};
		var ReactDebugCurrentFrame = ReactSharedInternals.ReactDebugCurrentFrame;
		function setCurrentlyValidatingElement(element) {
			if (element) {
				var owner = element._owner;
				var stack = describeUnknownElementTypeFrameInDEV(element.type, element._source, owner ? owner.type : null);
				ReactDebugCurrentFrame.setExtraStackFrame(stack);
			} else ReactDebugCurrentFrame.setExtraStackFrame(null);
		}
		function checkPropTypes(typeSpecs, values, location, componentName, element) {
			var has = Function.call.bind(hasOwnProperty);
			for (var typeSpecName in typeSpecs) if (has(typeSpecs, typeSpecName)) {
				var error$1 = void 0;
				try {
					if (typeof typeSpecs[typeSpecName] !== "function") {
						var err = Error((componentName || "React class") + ": " + location + " type `" + typeSpecName + "` is invalid; it must be a function, usually from the `prop-types` package, but received `" + typeof typeSpecs[typeSpecName] + "`.This often happens because of typos such as `PropTypes.function` instead of `PropTypes.func`.");
						err.name = "Invariant Violation";
						throw err;
					}
					error$1 = typeSpecs[typeSpecName](values, typeSpecName, componentName, location, null, "SECRET_DO_NOT_PASS_THIS_OR_YOU_WILL_BE_FIRED");
				} catch (ex) {
					error$1 = ex;
				}
				if (error$1 && !(error$1 instanceof Error)) {
					setCurrentlyValidatingElement(element);
					error("%s: type specification of %s `%s` is invalid; the type checker function must return `null` or an `Error` but returned a %s. You may have forgotten to pass an argument to the type checker creator (arrayOf, instanceOf, objectOf, oneOf, oneOfType, and shape all require an argument).", componentName || "React class", location, typeSpecName, typeof error$1);
					setCurrentlyValidatingElement(null);
				}
				if (error$1 instanceof Error && !(error$1.message in loggedTypeFailures)) {
					loggedTypeFailures[error$1.message] = true;
					setCurrentlyValidatingElement(element);
					error("Failed %s type: %s", location, error$1.message);
					setCurrentlyValidatingElement(null);
				}
			}
		}
		var isArrayImpl = Array.isArray;
		function isArray(a) {
			return isArrayImpl(a);
		}
		function typeName(value) {
			return typeof Symbol === "function" && Symbol.toStringTag && value[Symbol.toStringTag] || value.constructor.name || "Object";
		}
		function willCoercionThrow(value) {
			try {
				testStringCoercion(value);
				return false;
			} catch (e) {
				return true;
			}
		}
		function testStringCoercion(value) {
			return "" + value;
		}
		function checkKeyStringCoercion(value) {
			if (willCoercionThrow(value)) {
				error("The provided key is an unsupported type %s. This value must be coerced to a string before before using it here.", typeName(value));
				return testStringCoercion(value);
			}
		}
		var ReactCurrentOwner = ReactSharedInternals.ReactCurrentOwner;
		var RESERVED_PROPS = {
			key: true,
			ref: true,
			__self: true,
			__source: true
		};
		var specialPropKeyWarningShown;
		var specialPropRefWarningShown;
		var didWarnAboutStringRefs = {};
		function hasValidRef(config) {
			if (hasOwnProperty.call(config, "ref")) {
				var getter = Object.getOwnPropertyDescriptor(config, "ref").get;
				if (getter && getter.isReactWarning) return false;
			}
			return config.ref !== void 0;
		}
		function hasValidKey(config) {
			if (hasOwnProperty.call(config, "key")) {
				var getter = Object.getOwnPropertyDescriptor(config, "key").get;
				if (getter && getter.isReactWarning) return false;
			}
			return config.key !== void 0;
		}
		function warnIfStringRefCannotBeAutoConverted(config, self) {
			if (typeof config.ref === "string" && ReactCurrentOwner.current && self && ReactCurrentOwner.current.stateNode !== self) {
				var componentName = getComponentNameFromType(ReactCurrentOwner.current.type);
				if (!didWarnAboutStringRefs[componentName]) {
					error("Component \"%s\" contains the string ref \"%s\". Support for string refs will be removed in a future major release. This case cannot be automatically converted to an arrow function. We ask you to manually fix this case by using useRef() or createRef() instead. Learn more about using refs safely here: https://reactjs.org/link/strict-mode-string-ref", getComponentNameFromType(ReactCurrentOwner.current.type), config.ref);
					didWarnAboutStringRefs[componentName] = true;
				}
			}
		}
		function defineKeyPropWarningGetter(props, displayName) {
			var warnAboutAccessingKey = function() {
				if (!specialPropKeyWarningShown) {
					specialPropKeyWarningShown = true;
					error("%s: `key` is not a prop. Trying to access it will result in `undefined` being returned. If you need to access the same value within the child component, you should pass it as a different prop. (https://reactjs.org/link/special-props)", displayName);
				}
			};
			warnAboutAccessingKey.isReactWarning = true;
			Object.defineProperty(props, "key", {
				get: warnAboutAccessingKey,
				configurable: true
			});
		}
		function defineRefPropWarningGetter(props, displayName) {
			var warnAboutAccessingRef = function() {
				if (!specialPropRefWarningShown) {
					specialPropRefWarningShown = true;
					error("%s: `ref` is not a prop. Trying to access it will result in `undefined` being returned. If you need to access the same value within the child component, you should pass it as a different prop. (https://reactjs.org/link/special-props)", displayName);
				}
			};
			warnAboutAccessingRef.isReactWarning = true;
			Object.defineProperty(props, "ref", {
				get: warnAboutAccessingRef,
				configurable: true
			});
		}
		/**
		* Factory method to create a new React element. This no longer adheres to
		* the class pattern, so do not use new to call it. Also, instanceof check
		* will not work. Instead test $$typeof field against Symbol.for('react.element') to check
		* if something is a React Element.
		*
		* @param {*} type
		* @param {*} props
		* @param {*} key
		* @param {string|object} ref
		* @param {*} owner
		* @param {*} self A *temporary* helper to detect places where `this` is
		* different from the `owner` when React.createElement is called, so that we
		* can warn. We want to get rid of owner and replace string `ref`s with arrow
		* functions, and as long as `this` and owner are the same, there will be no
		* change in behavior.
		* @param {*} source An annotation object (added by a transpiler or otherwise)
		* indicating filename, line number, and/or other information.
		* @internal
		*/
		var ReactElement = function(type, key, ref, self, source, owner, props) {
			var element = {
				$$typeof: REACT_ELEMENT_TYPE,
				type,
				key,
				ref,
				props,
				_owner: owner
			};
			element._store = {};
			Object.defineProperty(element._store, "validated", {
				configurable: false,
				enumerable: false,
				writable: true,
				value: false
			});
			Object.defineProperty(element, "_self", {
				configurable: false,
				enumerable: false,
				writable: false,
				value: self
			});
			Object.defineProperty(element, "_source", {
				configurable: false,
				enumerable: false,
				writable: false,
				value: source
			});
			if (Object.freeze) {
				Object.freeze(element.props);
				Object.freeze(element);
			}
			return element;
		};
		/**
		* https://github.com/reactjs/rfcs/pull/107
		* @param {*} type
		* @param {object} props
		* @param {string} key
		*/
		function jsxDEV(type, config, maybeKey, source, self) {
			var propName;
			var props = {};
			var key = null;
			var ref = null;
			if (maybeKey !== void 0) {
				checkKeyStringCoercion(maybeKey);
				key = "" + maybeKey;
			}
			if (hasValidKey(config)) {
				checkKeyStringCoercion(config.key);
				key = "" + config.key;
			}
			if (hasValidRef(config)) {
				ref = config.ref;
				warnIfStringRefCannotBeAutoConverted(config, self);
			}
			for (propName in config) if (hasOwnProperty.call(config, propName) && !RESERVED_PROPS.hasOwnProperty(propName)) props[propName] = config[propName];
			if (type && type.defaultProps) {
				var defaultProps = type.defaultProps;
				for (propName in defaultProps) if (props[propName] === void 0) props[propName] = defaultProps[propName];
			}
			if (key || ref) {
				var displayName = typeof type === "function" ? type.displayName || type.name || "Unknown" : type;
				if (key) defineKeyPropWarningGetter(props, displayName);
				if (ref) defineRefPropWarningGetter(props, displayName);
			}
			return ReactElement(type, key, ref, self, source, ReactCurrentOwner.current, props);
		}
		var ReactCurrentOwner$1 = ReactSharedInternals.ReactCurrentOwner;
		var ReactDebugCurrentFrame$1 = ReactSharedInternals.ReactDebugCurrentFrame;
		function setCurrentlyValidatingElement$1(element) {
			if (element) {
				var owner = element._owner;
				var stack = describeUnknownElementTypeFrameInDEV(element.type, element._source, owner ? owner.type : null);
				ReactDebugCurrentFrame$1.setExtraStackFrame(stack);
			} else ReactDebugCurrentFrame$1.setExtraStackFrame(null);
		}
		var propTypesMisspellWarningShown = false;
		/**
		* Verifies the object is a ReactElement.
		* See https://reactjs.org/docs/react-api.html#isvalidelement
		* @param {?object} object
		* @return {boolean} True if `object` is a ReactElement.
		* @final
		*/
		function isValidElement(object) {
			return typeof object === "object" && object !== null && object.$$typeof === REACT_ELEMENT_TYPE;
		}
		function getDeclarationErrorAddendum() {
			if (ReactCurrentOwner$1.current) {
				var name = getComponentNameFromType(ReactCurrentOwner$1.current.type);
				if (name) return "\n\nCheck the render method of `" + name + "`.";
			}
			return "";
		}
		function getSourceInfoErrorAddendum(source) {
			if (source !== void 0) {
				var fileName = source.fileName.replace(/^.*[\\\/]/, "");
				var lineNumber = source.lineNumber;
				return "\n\nCheck your code at " + fileName + ":" + lineNumber + ".";
			}
			return "";
		}
		/**
		* Warn if there's no key explicitly set on dynamic arrays of children or
		* object keys are not valid. This allows us to keep track of children between
		* updates.
		*/
		var ownerHasKeyUseWarning = {};
		function getCurrentComponentErrorInfo(parentType) {
			var info = getDeclarationErrorAddendum();
			if (!info) {
				var parentName = typeof parentType === "string" ? parentType : parentType.displayName || parentType.name;
				if (parentName) info = "\n\nCheck the top-level render call using <" + parentName + ">.";
			}
			return info;
		}
		/**
		* Warn if the element doesn't have an explicit key assigned to it.
		* This element is in an array. The array could grow and shrink or be
		* reordered. All children that haven't already been validated are required to
		* have a "key" property assigned to it. Error statuses are cached so a warning
		* will only be shown once.
		*
		* @internal
		* @param {ReactElement} element Element that requires a key.
		* @param {*} parentType element's parent's type.
		*/
		function validateExplicitKey(element, parentType) {
			if (!element._store || element._store.validated || element.key != null) return;
			element._store.validated = true;
			var currentComponentErrorInfo = getCurrentComponentErrorInfo(parentType);
			if (ownerHasKeyUseWarning[currentComponentErrorInfo]) return;
			ownerHasKeyUseWarning[currentComponentErrorInfo] = true;
			var childOwner = "";
			if (element && element._owner && element._owner !== ReactCurrentOwner$1.current) childOwner = " It was passed a child from " + getComponentNameFromType(element._owner.type) + ".";
			setCurrentlyValidatingElement$1(element);
			error("Each child in a list should have a unique \"key\" prop.%s%s See https://reactjs.org/link/warning-keys for more information.", currentComponentErrorInfo, childOwner);
			setCurrentlyValidatingElement$1(null);
		}
		/**
		* Ensure that every element either is passed in a static location, in an
		* array with an explicit keys property defined, or in an object literal
		* with valid key property.
		*
		* @internal
		* @param {ReactNode} node Statically passed child of any type.
		* @param {*} parentType node's parent's type.
		*/
		function validateChildKeys(node, parentType) {
			if (typeof node !== "object") return;
			if (isArray(node)) for (var i = 0; i < node.length; i++) {
				var child = node[i];
				if (isValidElement(child)) validateExplicitKey(child, parentType);
			}
			else if (isValidElement(node)) {
				if (node._store) node._store.validated = true;
			} else if (node) {
				var iteratorFn = getIteratorFn(node);
				if (typeof iteratorFn === "function") {
					if (iteratorFn !== node.entries) {
						var iterator = iteratorFn.call(node);
						var step;
						while (!(step = iterator.next()).done) if (isValidElement(step.value)) validateExplicitKey(step.value, parentType);
					}
				}
			}
		}
		/**
		* Given an element, validate that its props follow the propTypes definition,
		* provided by the type.
		*
		* @param {ReactElement} element
		*/
		function validatePropTypes(element) {
			var type = element.type;
			if (type === null || type === void 0 || typeof type === "string") return;
			var propTypes;
			if (typeof type === "function") propTypes = type.propTypes;
			else if (typeof type === "object" && (type.$$typeof === REACT_FORWARD_REF_TYPE || type.$$typeof === REACT_MEMO_TYPE)) propTypes = type.propTypes;
			else return;
			if (propTypes) {
				var name = getComponentNameFromType(type);
				checkPropTypes(propTypes, element.props, "prop", name, element);
			} else if (type.PropTypes !== void 0 && !propTypesMisspellWarningShown) {
				propTypesMisspellWarningShown = true;
				error("Component %s declared `PropTypes` instead of `propTypes`. Did you misspell the property assignment?", getComponentNameFromType(type) || "Unknown");
			}
			if (typeof type.getDefaultProps === "function" && !type.getDefaultProps.isReactClassApproved) error("getDefaultProps is only used on classic React.createClass definitions. Use a static property named `defaultProps` instead.");
		}
		/**
		* Given a fragment, validate that it can only be provided with fragment props
		* @param {ReactElement} fragment
		*/
		function validateFragmentProps(fragment) {
			var keys = Object.keys(fragment.props);
			for (var i = 0; i < keys.length; i++) {
				var key = keys[i];
				if (key !== "children" && key !== "key") {
					setCurrentlyValidatingElement$1(fragment);
					error("Invalid prop `%s` supplied to `React.Fragment`. React.Fragment can only have `key` and `children` props.", key);
					setCurrentlyValidatingElement$1(null);
					break;
				}
			}
			if (fragment.ref !== null) {
				setCurrentlyValidatingElement$1(fragment);
				error("Invalid attribute `ref` supplied to `React.Fragment`.");
				setCurrentlyValidatingElement$1(null);
			}
		}
		var didWarnAboutKeySpread = {};
		function jsxWithValidation(type, props, key, isStaticChildren, source, self) {
			var validType = isValidElementType(type);
			if (!validType) {
				var info = "";
				if (type === void 0 || typeof type === "object" && type !== null && Object.keys(type).length === 0) info += " You likely forgot to export your component from the file it's defined in, or you might have mixed up default and named imports.";
				var sourceInfo = getSourceInfoErrorAddendum(source);
				if (sourceInfo) info += sourceInfo;
				else info += getDeclarationErrorAddendum();
				var typeString;
				if (type === null) typeString = "null";
				else if (isArray(type)) typeString = "array";
				else if (type !== void 0 && type.$$typeof === REACT_ELEMENT_TYPE) {
					typeString = "<" + (getComponentNameFromType(type.type) || "Unknown") + " />";
					info = " Did you accidentally export a JSX literal instead of a component?";
				} else typeString = typeof type;
				error("React.jsx: type is invalid -- expected a string (for built-in components) or a class/function (for composite components) but got: %s.%s", typeString, info);
			}
			var element = jsxDEV(type, props, key, source, self);
			if (element == null) return element;
			if (validType) {
				var children = props.children;
				if (children !== void 0) {
					if (isStaticChildren) {
						if (isArray(children)) {
							for (var i = 0; i < children.length; i++) validateChildKeys(children[i], type);
							if (Object.freeze) Object.freeze(children);
						} else error("React.jsx: Static children should always be an array. You are likely explicitly calling React.jsxs or React.jsxDEV. Use the Babel transform instead.");
					} else validateChildKeys(children, type);
				}
			}
			if (hasOwnProperty.call(props, "key")) {
				var componentName = getComponentNameFromType(type);
				var keys = Object.keys(props).filter(function(k) {
					return k !== "key";
				});
				var beforeExample = keys.length > 0 ? "{key: someKey, " + keys.join(": ..., ") + ": ...}" : "{key: someKey}";
				if (!didWarnAboutKeySpread[componentName + beforeExample]) {
					error("A props object containing a \"key\" prop is being spread into JSX:\n  let props = %s;\n  <%s {...props} />\nReact keys must be passed directly to JSX without using spread:\n  let props = %s;\n  <%s key={someKey} {...props} />", beforeExample, componentName, keys.length > 0 ? "{" + keys.join(": ..., ") + ": ...}" : "{}", componentName);
					didWarnAboutKeySpread[componentName + beforeExample] = true;
				}
			}
			if (type === REACT_FRAGMENT_TYPE) validateFragmentProps(element);
			else validatePropTypes(element);
			return element;
		}
		function jsxWithValidationStatic(type, props, key) {
			return jsxWithValidation(type, props, key, true);
		}
		function jsxWithValidationDynamic(type, props, key) {
			return jsxWithValidation(type, props, key, false);
		}
		var jsx = jsxWithValidationDynamic;
		var jsxs = jsxWithValidationStatic;
		exports.Fragment = REACT_FRAGMENT_TYPE;
		exports.jsx = jsx;
		exports.jsxs = jsxs;
	})();
}));
//#endregion
//#region node_modules/react/jsx-runtime.js
var require_jsx_runtime = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = require_react_jsx_runtime_development();
}));
//#endregion
//#region src/components/ui.jsx
var import_jsx_runtime$3 = require_jsx_runtime();
function Chip({ children, tone, title, dot = true }) {
	const resolved = tone ?? toneFor(children);
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
		className: "chip",
		"data-tone": resolved,
		title,
		children: [dot ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("i", { className: "dot" }) : null, children]
	});
}
function Panel({ eyebrow, title, actions, footer, tight, children, className = "" }) {
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("section", {
		className: `panel ${className}`.trim(),
		children: [
			(title || actions) && /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("header", {
				className: "panel-header",
				children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", { children: [eyebrow ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
					className: "panel-eyebrow",
					children: eyebrow
				}) : null, title ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("h2", { children: title }) : null] }), actions ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
					className: "actions",
					children: actions
				}) : null]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
				className: `panel-body${tight ? " tight" : ""}`,
				children
			}),
			footer ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("footer", {
				className: "panel-footer",
				children: footer
			}) : null
		]
	});
}
function Button({ children, variant = "default", busy, disabled, className = "", ...rest }) {
	const classes = [
		"btn",
		variant !== "default" ? variant : "",
		className
	].filter(Boolean).join(" ");
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("button", {
		className: classes,
		"data-variant": variant,
		disabled: disabled || busy,
		...rest,
		children: [busy ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
			className: "spinner",
			"aria-hidden": "true"
		}) : null, children]
	});
}
/**
* Server-supplied limitations, rendered as-is. The strings come from the core
* service (e.g. "video generation requires an approved online provider"), so the
* UI adds no interpretation of its own.
*/
function Banner({ tone, title, children, items }) {
	const list = items?.filter(Boolean) ?? [];
	if (!title && !children && list.length === 0) return null;
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
		className: "banner",
		"data-tone": tone,
		role: "status",
		children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
			className: "grow",
			children: [
				title ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: title }) : null,
				children,
				list.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("ul", { children: list.map((item, index) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("li", { children: item }, index)) })
			]
		})
	});
}
function ErrorNote({ error, title = "Request failed" }) {
	if (!error) return null;
	const code = error.code ?? "error";
	const limitation = error.limitation ?? null;
	const detail = error.detail;
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Banner, {
		tone: error.unavailable ? "warn" : "bad",
		title,
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", { children: error.message }),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
				className: "row",
				style: { marginTop: 7 },
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Chip, {
						tone: error.unavailable ? "warn" : "bad",
						children: code
					}),
					error.status ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Chip, {
						tone: "info",
						children: ["HTTP ", error.status]
					}) : null,
					error.route ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Chip, {
						tone: "violet",
						dot: false,
						children: error.route
					}) : null
				]
			}),
			limitation ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
				className: "small soft",
				style: { margin: "8px 0 0" },
				children: ["Limitation: ", limitation]
			}) : null,
			detail ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("pre", {
				className: "code",
				style: { marginTop: 8 },
				children: typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)
			}) : null
		]
	});
}
function EmptyState({ title, children, action }) {
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
		className: "empty-state",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: title }),
			children ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", { children }) : null,
			action ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
				className: "row",
				style: {
					justifyContent: "center",
					marginTop: 6
				},
				children: action
			}) : null
		]
	});
}
function Field({ label, hint, children }) {
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("label", {
		className: "field",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", { children: label }),
			children,
			hint ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
				className: "hint",
				children: hint
			}) : null
		]
	});
}
function Stat({ label, value, note, small }) {
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
		className: "stat",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
				className: "stat-label",
				children: label
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
				className: `stat-value${small ? " small" : ""}`,
				children: value ?? "—"
			}),
			note ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
				className: "stat-note",
				children: note
			}) : null
		]
	});
}
function Stats({ children }) {
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
		className: "stats",
		children
	});
}
function Progress({ value }) {
	const percent = Math.max(0, Math.min(100, Math.round((value ?? 0) * 100)));
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
		className: "progress",
		role: "progressbar",
		"aria-valuenow": percent,
		"aria-valuemin": 0,
		"aria-valuemax": 100,
		children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", { style: { width: `${percent}%` } })
	});
}
function CopyButton({ text, label = "Copy", copiedLabel = "Copied", ...rest }) {
	const [copied, setCopied] = useState(false);
	const timer = useRef(null);
	useEffect(() => () => clearTimeout(timer.current), []);
	const copy = useCallback(async () => {
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			const ta = document.createElement("textarea");
			ta.value = text;
			ta.style.position = "fixed";
			ta.style.opacity = "0";
			document.body.appendChild(ta);
			ta.select();
			try {
				document.execCommand("copy");
			} catch {}
			document.body.removeChild(ta);
		}
		setCopied(true);
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setCopied(false), 1600);
	}, [text]);
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
		onClick: copy,
		...rest,
		children: copied ? copiedLabel : label
	});
}
//#endregion
//#region src/mentions.js
/** The suggestion categories, in display order. */
const MENTION_CATEGORIES = Object.freeze([
	"workspaces",
	"models",
	"tools",
	"resources",
	"services"
]);
/** Human labels for each category. */
const CATEGORY_LABELS = Object.freeze({
	workspaces: "Apps & workspaces",
	models: "Models",
	tools: "Tools & capabilities",
	resources: "Documents & assets",
	services: "Connected services"
});
/**
* Parse a serialised prompt into segments. Text runs and `@label` tokens are
* split; a `@label` that matches a known mention (supplied via `known`) is
* kept as a mention token, otherwise it is plain text so arbitrary typing is
* never upgraded to a mention.
*
* @param {string} text the prompt text
* @param {Array} [known] known mentions [{id,label,category,kind}] to recognise
* @returns {Array} segments
*/
function parsePrompt(text, known = []) {
	const value = String(text ?? "");
	if (!value) return [];
	const raw = [];
	const parts = value.split("@");
	if (parts[0]) raw.push({
		type: "text",
		value: parts[0]
	});
	for (let i = 1; i < parts.length; i++) {
		const run = parts[i];
		const match = run.match(/^([^\s@]*)/);
		const token = match ? match[1] : run;
		const rest = match ? run.slice(token.length) : "";
		const knownMention = known.find((m) => m.label === token);
		if (knownMention && token) {
			raw.push({
				type: "mention",
				...knownMention
			});
			if (rest) raw.push({
				type: "text",
				value: rest
			});
		} else raw.push({
			type: "text",
			value: "@" + run
		});
	}
	return mergeText(raw);
}
/** Merge consecutive text segments so a prompt is one run per mention. */
function mergeText(segments) {
	const out = [];
	for (const segment of segments) {
		const last = out[out.length - 1];
		if (segment.type === "text" && last?.type === "text") last.value += segment.value;
		else out.push({ ...segment });
	}
	return out;
}
/**
* Serialise segments back to prompt text. Mentions render as `@label`.
*
* @param {Array} segments
* @returns {string}
*/
function serializePrompt(segments) {
	return (segments ?? []).map((segment) => segment.type === "mention" ? `@${segment.label}` : segment.value ?? "").join("");
}
/**
* Find an active @ mention trigger at the caret. A trigger is an `@` followed
* by a contiguous non-space, non-@ run up to the caret. Returns the query
* (text after @) and the trigger's start/end offsets, or null when no trigger
* is active.
*
* @param {string} text the current prompt text
* @param {number} caret the caret position
* @returns {{query:string, start:number, end:number}|null}
*/
function findMentionTrigger(text, caret) {
	const value = String(text ?? "");
	const pos = Math.max(0, Math.min(caret ?? 0, value.length));
	let end = pos;
	while (end > 0 && !/\s/.test(value[end - 1]) && value[end - 1] !== "@") end -= 1;
	if (end === pos && pos > 0 && /\s/.test(value[pos - 1])) return null;
	if (end === 0 || value[end - 1] !== "@") return null;
	const start = end - 1;
	return {
		query: value.slice(start + 1, pos),
		start,
		end: pos
	};
}
/**
* Insert a mention token, replacing an active trigger (the `@query` span) or
* appending at the caret when no trigger is active.
*
* @param {Array} segments the current segments
* @param {object} mention the mention to insert {id,label,category,kind}
* @param {{query:string,start:number,end:number}|null} trigger
* @returns {Array} new segments
*/
function insertMention(segments, mention, trigger) {
	const current = segments ?? [];
	if (trigger) {
		const before = sliceText(current, 0, trigger.start);
		const after = sliceText(current, trigger.end, Infinity);
		return [
			...before,
			{
				type: "mention",
				...mention
			},
			...after
		];
	}
	return [...current, {
		type: "mention",
		...mention
	}];
}
/** Extract the text/segments between two offsets, reconstructing text runs. */
function sliceText(segments, from, to) {
	const out = [];
	let offset = 0;
	for (const segment of segments) {
		const len = segment.type === "mention" ? segment.label.length + 1 : (segment.value ?? "").length;
		const segStart = offset;
		const segEnd = offset + len;
		offset = segEnd;
		if (segEnd <= from) continue;
		if (segStart >= to) break;
		if (segment.type === "mention") {
			if (segStart >= from && segEnd <= to) out.push({ ...segment });
			else out.push({
				type: "text",
				value: `@${segment.label}`
			});
		} else {
			const sliceStart = Math.max(from, segStart) - segStart;
			const sliceEnd = Math.min(to, segEnd) - segStart;
			out.push({
				type: "text",
				value: segment.value.slice(sliceStart, sliceEnd)
			});
		}
	}
	return out.filter((segment) => segment.type === "text" ? segment.value !== "" : true);
}
/**
* Remove the mention token that ends at the given caret (for Backspace).
* Returns the new segments and whether a mention was removed.
*
* @param {Array} segments
* @param {number} caret
* @returns {{segments:Array, removed:boolean}}
*/
function removeMentionAt(segments, caret) {
	const current = segments ?? [];
	let offset = 0;
	for (let i = 0; i < current.length; i++) {
		const segment = current[i];
		const len = segment.type === "mention" ? segment.label.length + 1 : (segment.value ?? "").length;
		if (segment.type === "mention" && offset + len === caret) {
			const next = current.slice();
			next.splice(i, 1);
			return {
				segments: next,
				removed: true
			};
		}
		offset += len;
	}
	return {
		segments: current,
		removed: false
	};
}
/**
* Build the suggestion catalogue for a workspace context. The caller supplies
* what is actually available; this function groups and normalises it. Only
* supplied items appear — a disconnected service is never offered.
*
* @param {object} context
* @param {Array} [context.workspaces] app/workspace mentions
* @param {Array} [context.models] model mentions
* @param {Array} [context.tools] tool/capability mentions
* @param {Array} [context.resources] document/asset mentions
* @param {Array} [context.services] connected-service mentions
* @returns {Array} categories [{id,label,items}]
*/
function buildSuggestionSet(context = {}) {
	const groups = {
		workspaces: context.workspaces ?? [],
		models: context.models ?? [],
		tools: context.tools ?? [],
		resources: context.resources ?? [],
		services: context.services ?? []
	};
	return MENTION_CATEGORIES.map((id) => ({
		id,
		label: CATEGORY_LABELS[id],
		items: (groups[id] ?? []).filter(Boolean).map(normaliseMention)
	})).filter((category) => category.items.length > 0);
}
/** Ensure a suggestion has the shape the composer expects. */
function normaliseMention(item) {
	return {
		id: item.id ?? item.label,
		label: item.label,
		kind: item.kind ?? item.id ?? "item",
		category: item.category,
		description: item.description ?? ""
	};
}
/**
* Filter a suggestion set by a query string, matching against label and
* description, case-insensitively. An empty query returns everything.
*
* @param {Array} categories
* @param {string} query
* @returns {Array} filtered categories (empty categories dropped)
*/
function filterSuggestions(categories, query) {
	const q = String(query ?? "").trim().toLowerCase();
	if (!q) return categories;
	return categories.map((category) => ({
		...category,
		items: category.items.filter((item) => item.label.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q))
	})).filter((category) => category.items.length > 0);
}
/** A flat, ordered list of all suggestions across categories (for keyboard nav). */
function flatSuggestions(categories) {
	return (categories ?? []).flatMap((category) => category.items);
}
/**
* Move a keyboard selection within a list of length n.
*
* @param {number} current the current index (-1 for none)
* @param {number} length the number of items
* @param {'ArrowDown'|'ArrowUp'|'Home'|'End'} key
* @returns {number} the next index
*/
function moveSelection(current, length, key) {
	if (length <= 0) return -1;
	if (key === "ArrowDown") return current < 0 ? 0 : Math.min(length - 1, current + 1);
	if (key === "ArrowUp") return current <= 0 ? 0 : current - 1;
	if (key === "Home") return 0;
	if (key === "End") return length - 1;
	return current;
}
/**
* Find the flat index of the first suggestion matching a query, used to
* pre-select a strong match (exact label, then prefix).
*
* @param {Array} categories
* @param {string} query
* @returns {number} index or -1
*/
function firstMatchIndex(categories, query) {
	const flat = flatSuggestions(categories);
	const q = String(query ?? "").trim().toLowerCase();
	if (!q) return -1;
	const exact = flat.findIndex((item) => item.label.toLowerCase() === q);
	if (exact >= 0) return exact;
	return flat.findIndex((item) => item.label.toLowerCase().startsWith(q));
}
//#endregion
//#region src/components/PromptComposer.jsx
/** Debounce a fast-changing value (the autocomplete query). */
function useDebounced(value, delay = 120) {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const id = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(id);
	}, [value, delay]);
	return debounced;
}
function PromptComposer({ workspace = "chat", context = {}, value = "", onChange, onGenerate, models = [], model, onModelChange, onAttachFiles, history = [], onHistorySelect, placeholder = "Describe what to create…", generateLabel = "Generate", busy = false, maxLength = 4e3 }) {
	const categories = useMemo(() => buildSuggestionSet(context), [context]);
	const allMentions = useMemo(() => flatSuggestions(categories), [categories]);
	const [segments, setSegments] = useState(() => parsePrompt(value, allMentions));
	const [open, setOpen] = useState(false);
	const [index, setIndex] = useState(-1);
	const textareaRef = useRef(null);
	const fileInputRef = useRef(null);
	useEffect(() => {
		setSegments(parsePrompt(value, allMentions));
	}, [value, allMentions]);
	const text = serializePrompt(segments);
	const trigger = useMemo(() => {
		const caret = textareaRef.current?.selectionStart ?? text.length;
		return findMentionTrigger(text, caret);
	}, [text]);
	const debouncedQuery = useDebounced(trigger?.query ?? "");
	const filtered = useMemo(() => trigger ? filterSuggestions(categories, debouncedQuery) : [], [
		trigger,
		categories,
		debouncedQuery
	]);
	const flat = useMemo(() => flatSuggestions(filtered), [filtered]);
	useEffect(() => {
		if (!open) return;
		setIndex((current) => {
			if (current >= flat.length) return flat.length - 1;
			if (flat.length && current < 0) return firstMatchIndex(filtered, debouncedQuery);
			return current;
		});
	}, [
		flat,
		open,
		filtered,
		debouncedQuery
	]);
	const commit = useCallback((next) => {
		setSegments(next);
		onChange?.(serializePrompt(next));
	}, [onChange]);
	const handleChange = (event) => {
		const nextText = event.target.value;
		const caret = event.target.selectionStart;
		const next = parsePrompt(nextText, allMentions);
		setSegments(next);
		onChange?.(nextText);
		const t = findMentionTrigger(nextText, caret);
		if (t) {
			setOpen(true);
			setIndex(firstMatchIndex(filterCategories(nextText, t.query, categories), t.query));
		} else {
			setOpen(false);
			setIndex(-1);
		}
	};
	const selectMention = (mention) => {
		const caret = textareaRef.current?.selectionStart ?? text.length;
		const t = findMentionTrigger(text, caret);
		const next = insertMention(segments, mention, t);
		commit(next);
		setOpen(false);
		setIndex(-1);
		const caretText = serializePrompt(next);
		requestAnimationFrame(() => {
			const el = textareaRef.current;
			if (el) {
				const pos = t ? t.start + mention.label.length + 1 : caretText.length;
				el.focus();
				el.setSelectionRange(pos, pos);
			}
		});
	};
	const onKeyDown = (event) => {
		if (open && flat.length) {
			if (event.key === "ArrowDown") {
				event.preventDefault();
				setIndex((current) => moveSelection(current, flat.length, "ArrowDown"));
				return;
			}
			if (event.key === "ArrowUp") {
				event.preventDefault();
				setIndex((current) => moveSelection(current, flat.length, "ArrowUp"));
				return;
			}
			if (event.key === "Enter" || event.key === "Tab") {
				event.preventDefault();
				if (index >= 0 && index < flat.length) selectMention(flat[index]);
				return;
			}
			if (event.key === "Escape") {
				event.preventDefault();
				setOpen(false);
				setIndex(-1);
				return;
			}
		}
		if (event.key === "Backspace" && !open) {
			const caret = textareaRef.current?.selectionStart ?? 0;
			const { segments: next, removed } = removeMentionAt(segments, caret);
			if (removed) {
				event.preventDefault();
				commit(next);
			}
		}
	};
	const handleDrop = (event) => {
		event.preventDefault();
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length) onAttachFiles?.(files);
	};
	const handlePaste = (event) => {
		const files = Array.from(event.clipboardData?.files ?? []);
		if (files.length) {
			event.preventDefault();
			onAttachFiles?.(files);
		}
	};
	const insertHistory = (entry) => {
		const next = parsePrompt(entry, allMentions);
		setSegments(next);
		onChange?.(entry);
		onHistorySelect?.(entry);
	};
	const mentions = segments.filter((segment) => segment.type === "mention");
	const overLimit = text.length > maxLength;
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
		className: `prompt-composer${open && flat.length ? " menu-open" : ""}`,
		children: [
			history.length > 0 && !text ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
				className: "prompt-history",
				role: "listbox",
				"aria-label": "Recent prompts",
				children: history.slice(0, 6).map((entry, i) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("button", {
					type: "button",
					className: "prompt-history-item",
					onClick: () => insertHistory(entry),
					children: entry
				}, i))
			}) : null,
			mentions.length > 0 ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
				className: "prompt-mentions",
				"aria-label": "Active mentions",
				children: mentions.map((mention, i) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
					className: "prompt-mention-chip",
					"data-category": mention.category,
					title: mention.description || mention.label,
					children: ["@", mention.label]
				}, `${mention.id}-${i}`))
			}) : null,
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("textarea", {
				ref: textareaRef,
				className: "prompt-textarea",
				value: text,
				placeholder,
				rows: 3,
				maxLength,
				onChange: handleChange,
				onKeyDown,
				onDrop: handleDrop,
				onDragOver: (event) => event.preventDefault(),
				onPaste: handlePaste,
				"aria-label": "Prompt"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
				className: "prompt-toolbar",
				children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
					className: "prompt-tools",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("button", {
							type: "button",
							className: "prompt-tool",
							onClick: () => fileInputRef.current?.click(),
							title: "Attach files",
							"aria-label": "Attach files",
							children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
								"aria-hidden": "true",
								children: "◴"
							}), " Attach"]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("input", {
							ref: fileInputRef,
							type: "file",
							multiple: true,
							className: "prompt-file-input",
							onChange: (event) => {
								const files = Array.from(event.target.files ?? []);
								if (files.length) onAttachFiles?.(files);
								event.target.value = "";
							},
							"aria-hidden": "true",
							tabIndex: -1
						}),
						models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("select", {
							className: "prompt-model",
							value: model ?? "",
							onChange: (event) => onModelChange?.(event.target.value),
							"aria-label": "Model",
							children: models.map((id) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("option", {
								value: id,
								children: id
							}, id))
						}) : null
					]
				}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
					className: "prompt-meta",
					children: [
						text.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
							className: `prompt-count${overLimit ? " over" : ""}`,
							children: [
								text.length,
								"/",
								maxLength
							]
						}) : null,
						text ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("button", {
							type: "button",
							className: "prompt-tool",
							onClick: () => {
								setSegments(parsePrompt("", allMentions));
								onChange?.("");
							},
							children: "Clear"
						}) : null,
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
							type: "submit",
							variant: "primary",
							disabled: busy || !text.trim() || overLimit,
							onClick: () => onGenerate?.(serializePrompt(segments), segments),
							children: busy ? "Working…" : generateLabel
						})
					]
				})]
			}),
			open && flat.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("ul", {
				className: "mention-menu",
				role: "listbox",
				"aria-label": "Mention suggestions",
				children: filtered.map((category) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("li", {
					className: "mention-group",
					role: "presentation",
					children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
						className: "mention-group-label",
						children: category.label
					}), category.items.map((item) => {
						const flatIndex = flat.indexOf(item);
						return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("button", {
							type: "button",
							role: "option",
							"aria-selected": index === flatIndex,
							className: `mention-item${index === flatIndex ? " active" : ""}`,
							onMouseDown: (event) => {
								event.preventDefault();
								selectMention(item);
							},
							onMouseEnter: () => setIndex(flatIndex),
							children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
								className: "mention-item-label",
								children: ["@", item.label]
							}), item.description ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
								className: "mention-item-desc",
								children: item.description
							}) : null]
						}, item.id);
					})]
				}, category.id))
			}) : null
		]
	});
}
/** Local filter helper for the initial index on input (keeps test surface small). */
function filterCategories(text, query, categories) {
	return filterSuggestions(categories, query);
}
//#endregion
//#region src/documents.js
var documents_exports = /* @__PURE__ */ __exportAll({
	FORMAT_CATALOGUE: () => FORMAT_CATALOGUE,
	FORMAT_CATEGORIES: () => FORMAT_CATEGORIES,
	detectFormat: () => detectFormat,
	extractImageDimensions: () => extractImageDimensions,
	formatEntry: () => formatEntry,
	ingestDocument: () => ingestDocument,
	isReferenceable: () => isReferenceable,
	parsedFormatIds: () => parsedFormatIds,
	previewDocument: () => previewDocument
});
/** Look up a catalogue entry by id. */
function formatEntry(id) {
	return FORMAT_CATALOGUE.find((entry) => entry.id === id) ?? null;
}
/** The list of format ids that have a real ('full') parser. */
function parsedFormatIds() {
	return FORMAT_CATALOGUE.filter((entry) => entry.support === "full").map((entry) => entry.id);
}
/** Detect a format from the buffer's magic bytes, then the filename. */
function detectFormat(buffer, filename = "") {
	const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? "");
	const ext = (filename.split(".").pop() ?? "").toLowerCase();
	for (const sig of SIGNATURES) if (buf.length > sig.at + sig.bytes.length) {
		if (!sig.bytes.every((byte, i) => buf[sig.at + i] === byte)) continue;
		if (sig.id === "webp" && buf.slice(8, 12).toString("ascii") !== "WEBP") continue;
		if (sig.id === "wav" && buf.slice(8, 12).toString("ascii") !== "WAVE") continue;
		if (sig.id === "zip") return resolveZipContainer(ext);
		if (sig.id === "mp4" || sig.id === "m4a") {
			const brand = buf.slice(8, 12).toString("ascii");
			if (sig.id === "m4a" && /^(M4A|mp42|mp41|isom)/i.test(brand)) return {
				...formatEntry("m4a"),
				detectedBy: "signature"
			};
			if (sig.id === "mp4") return {
				...formatEntry("mp4"),
				detectedBy: "signature"
			};
		}
		const entry = formatEntry(sig.id);
		if (entry) return {
			...entry,
			detectedBy: "signature"
		};
	}
	const byExt = FORMAT_CATALOGUE.find((entry) => entry.extensions.includes(ext));
	if (byExt) return {
		...byExt,
		detectedBy: "extension"
	};
	if (buf.length > 0 && buf.slice(0, 1024).every((byte) => byte === 9 || byte === 10 || byte === 13 || byte >= 32 && byte < 127 || byte >= 128)) return {
		...formatEntry("txt"),
		detectedBy: "content"
	};
	return {
		...formatEntry("unknown"),
		detectedBy: "none",
		id: "unknown",
		label: "Unknown",
		category: "text",
		mime: "application/octet-stream",
		support: "unsupported",
		capabilities: []
	};
}
/** Map a ZIP container (docx/xlsx/pptx/odt) by extension. */
function resolveZipContainer(ext) {
	if (ext === "docx") return {
		...formatEntry("docx"),
		detectedBy: "signature"
	};
	if (ext === "xlsx" || ext === "xlsm") return {
		...formatEntry("xlsx"),
		detectedBy: "signature"
	};
	if (ext === "pptx") return {
		...formatEntry("pptx"),
		detectedBy: "signature"
	};
	if (ext === "odt") return {
		...formatEntry("odt"),
		detectedBy: "signature"
	};
	if (ext === "ods") return {
		...formatEntry("ods"),
		detectedBy: "signature"
	};
	if (ext === "odp") return {
		...formatEntry("odp"),
		detectedBy: "signature"
	};
	return {
		...formatEntry("zip" in FORMAT_CATALOGUE ? "zip" : "unknown"),
		detectedBy: "signature"
	};
}
/**
* Ingest a document: detect its format and run the appropriate parser.
*
* @param {object} input
* @param {Buffer} input.buffer the file bytes
* @param {string} input.filename the original filename (never overwritten)
* @returns {object} a Document model:
*   { id, filename, format, label, category, mime, support, detectedBy,
*     size, capabilities, text, tables, headings, structure, dimensions,
*     warnings, originalPreserved }
*/
function ingestDocument({ buffer, filename }) {
	const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? "");
	const detected = detectFormat(buf, filename);
	const warnings = [];
	const base = {
		id: filename || "document",
		filename,
		format: detected.id,
		label: detected.label,
		category: detected.category,
		mime: detected.mime,
		support: detected.support,
		detectedBy: detected.detectedBy,
		size: buf.length,
		capabilities: detected.capabilities,
		originalPreserved: true
	};
	if (detected.support === "unsupported") {
		warnings.push(`No parser is implemented for ${detected.label} (.${(filename.split(".").pop() ?? "").toLowerCase()}). The file is identified but not parsed.`);
		return {
			...base,
			text: null,
			tables: [],
			headings: [],
			structure: null,
			dimensions: null,
			warnings
		};
	}
	if (detected.support === "metadata") {
		const meta = extractMetadata(buf, detected.id);
		return {
			...base,
			text: null,
			tables: [],
			headings: [],
			structure: null,
			dimensions: meta.dimensions ?? null,
			warnings
		};
	}
	const parsed = parseDocument(buf, detected.id);
	return {
		...base,
		...parsed,
		warnings
	};
}
/** Extract metadata (currently image dimensions) for metadata-only formats. */
function extractMetadata(buf, formatId) {
	return { dimensions: extractImageDimensions(buf, formatId) };
}
/** Dispatch to the parser for a 'full' format. */
function parseDocument(buf, formatId) {
	const text = buf.toString("utf8");
	switch (formatId) {
		case "json": return parseJson(text);
		case "csv": return parseDelimited(text, ",");
		case "tsv": return parseDelimited(text, "	");
		case "xml": return parseXml(text);
		case "html": return parseHtml(text);
		case "md": return parseMarkdown(text);
		case "svg":
		case "gltf": return parseJson(text);
		case "obj": return parseObj(text);
		case "ini": return parseIni(text);
		case "ipynb": return parseJson(text);
		case "yaml":
		case "toml": return {
			text,
			tables: [],
			headings: [],
			structure: extractLooseStructure(text),
			dimensions: null
		};
		default: return {
			text,
			tables: [],
			headings: [],
			structure: null,
			dimensions: null
		};
	}
}
/** Parse JSON, extracting text and a structural summary. */
function parseJson(text) {
	let value;
	try {
		value = JSON.parse(text);
	} catch (error) {
		return {
			text,
			tables: [],
			headings: [],
			structure: null,
			dimensions: null,
			warnings: [`Invalid JSON: ${error.message}`]
		};
	}
	return {
		text,
		tables: [],
		headings: [],
		structure: jsonStructure(value),
		dimensions: null
	};
}
/** A structural summary of a JSON value. */
function jsonStructure(value) {
	if (Array.isArray(value)) return {
		type: "array",
		length: value.length,
		items: value.slice(0, 5).map(jsonStructure)
	};
	if (value && typeof value === "object") {
		const keys = Object.keys(value);
		return {
			type: "object",
			keys,
			properties: keys.slice(0, 10).map((key) => ({
				key,
				type: jsonType(value[key])
			}))
		};
	}
	return { type: jsonType(value) };
}
function jsonType(value) {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}
/** Parse a delimited format (CSV/TSV) into tables. */
function parseDelimited(text, delimiter) {
	const rows = splitDelimited(text, delimiter);
	const table = {
		columns: rows[0] ?? [],
		rows: rows.slice(1)
	};
	return {
		text,
		tables: [table],
		headings: table.columns,
		structure: {
			type: "table",
			columns: table.columns,
			rowCount: table.rows.length
		},
		dimensions: null
	};
}
/** Split delimited text respecting quotes. */
function splitDelimited(text, delimiter) {
	const rows = [];
	let row = [];
	let field = "";
	let inQuotes = false;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (inQuotes) {
			if (char === "\"" && text[i + 1] === "\"") {
				field += "\"";
				i++;
			} else if (char === "\"") inQuotes = false;
			else field += char;
		} else if (char === "\"") inQuotes = true;
		else if (char === delimiter) {
			row.push(field);
			field = "";
		} else if (char === "\n") {
			row.push(field);
			rows.push(row);
			row = [];
			field = "";
		} else if (char !== "\r") field += char;
	}
	if (field || row.length) {
		row.push(field);
		rows.push(row);
	}
	return rows.filter((r) => r.length && !(r.length === 1 && r[0] === ""));
}
/** A lightweight XML parse: extract text, tags, and a tree. */
function parseXml(text) {
	const tags = [...text.matchAll(/<\/?([a-zA-Z][\w:-]*)/g)].map((m) => m[1]);
	const stripped = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
	const uniqueTags = [...new Set(tags)];
	return {
		text: stripped,
		tables: [],
		headings: uniqueTags,
		structure: {
			type: "xml",
			tags: uniqueTags
		},
		dimensions: null
	};
}
/** HTML: extract text and headings (h1–h6). */
function parseHtml(text) {
	const headings = [...text.matchAll(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => stripTags(m[2]).trim()).filter(Boolean);
	return {
		text: text.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
		tables: [],
		headings,
		structure: {
			type: "html",
			headingCount: headings.length
		},
		dimensions: null
	};
}
function stripTags(text) {
	return String(text).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}
/** Markdown: extract text and headings. */
function parseMarkdown(text) {
	const headings = [...text.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) => m[1].trim());
	return {
		text,
		tables: [],
		headings,
		structure: {
			type: "markdown",
			headingCount: headings.length
		},
		dimensions: null
	};
}
/** OBJ: extract text and a structural summary (vertex/face counts). */
function parseObj(text) {
	const lines = text.split("\n");
	let vertices = 0;
	let faces = 0;
	let elements = 0;
	for (const line of lines) {
		const trimmed = line.trim();
		if (trimmed.startsWith("v ")) vertices++;
		else if (trimmed.startsWith("f ")) faces++;
		else if (trimmed.startsWith("o ") || trimmed.startsWith("g ")) elements++;
	}
	return {
		text,
		tables: [],
		headings: [],
		structure: {
			type: "obj",
			vertices,
			faces,
			objects: elements
		},
		dimensions: null
	};
}
/** INI: extract text and a key/section structure. */
function parseIni(text) {
	const sections = {};
	let current = "__root__";
	for (const line of text.split("\n")) {
		const trimmed = line.trim();
		if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
			current = trimmed.slice(1, -1);
			sections[current] = {};
			continue;
		}
		const eq = trimmed.indexOf("=");
		if (eq > 0 && sections[current]) sections[current][trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
	}
	return {
		text,
		tables: [],
		headings: Object.keys(sections),
		structure: {
			type: "ini",
			sections
		},
		dimensions: null
	};
}
/** A loose key/value structure for YAML/TOML (text is preserved verbatim). */
function extractLooseStructure(text) {
	const keys = [...text.matchAll(/^[\s]*([A-Za-z_][\w-]*)\s*[:=]/gm)].map((m) => m[1]);
	return {
		type: "structured-text",
		keys: [...new Set(keys)]
	};
}
/** Extract pixel dimensions from common image headers. */
function extractImageDimensions(buf, formatId) {
	if (!Buffer.isBuffer(buf)) return null;
	try {
		if (formatId === "png" && buf.length >= 24) return {
			width: buf.readUInt32BE(16),
			height: buf.readUInt32BE(20)
		};
		if (formatId === "jpeg") {
			let offset = 2;
			while (offset < buf.length) {
				if (buf[offset] !== 255) {
					offset++;
					continue;
				}
				const marker = buf[offset + 1];
				if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) return {
					width: buf.readUInt16BE(offset + 7),
					height: buf.readUInt16BE(offset + 5)
				};
				const length = buf.readUInt16BE(offset + 2);
				offset += 2 + length;
			}
		}
		if (formatId === "gif" && buf.length > 10) return {
			width: buf.readUInt16LE(6),
			height: buf.readUInt16LE(8)
		};
		if (formatId === "bmp" && buf.length > 22) return {
			width: Math.abs(buf.readInt32LE(18)),
			height: Math.abs(buf.readInt32LE(22))
		};
		if (formatId === "webp" && buf.length > 30) {
			const chunk = buf.slice(12, 16).toString("ascii");
			if (chunk === "VP8 ") return {
				width: buf.readUInt16LE(26) & 16383,
				height: buf.readUInt16LE(28) & 16383
			};
			if (chunk === "VP8L") return {
				width: (buf.readUInt16LE(24) & 16383) + 1,
				height: (buf.readUInt16LE(24) >> 14 & 16383) + 1
			};
			if (chunk === "VP8X") return {
				width: (buf.readUInt32LE(24) & 16777215) + 1,
				height: (buf.readUInt32LE(27) & 16777215) + 1
			};
		}
	} catch {
		return null;
	}
	return null;
}
/** A short text preview of a document (first N chars of extracted text). */
function previewDocument(doc, max = 240) {
	if (!doc.text) return null;
	const text = doc.text.replace(/\s+/g, " ").trim();
	return text.length > max ? `${text.slice(0, max)}…` : text;
}
/** Whether a document can be referenced in a generation workflow (has usable text). */
function isReferenceable(doc) {
	return Boolean(doc.text && doc.text.trim());
}
var FORMAT_CATEGORIES, FORMAT_CATALOGUE, SIGNATURES;
var init_documents = __esmMin((() => {
	FORMAT_CATEGORIES = Object.freeze([
		"text",
		"spreadsheet",
		"presentation",
		"image",
		"audio",
		"video",
		"3d",
		"code"
	]);
	FORMAT_CATALOGUE = Object.freeze([
		{
			id: "txt",
			label: "Plain text",
			category: "text",
			extensions: ["txt"],
			mime: "text/plain",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "md",
			label: "Markdown",
			category: "text",
			extensions: ["md", "markdown"],
			mime: "text/markdown",
			support: "full",
			capabilities: ["text", "headings"]
		},
		{
			id: "rtf",
			label: "Rich Text",
			category: "text",
			extensions: ["rtf"],
			mime: "application/rtf",
			support: "metadata",
			capabilities: []
		},
		{
			id: "pdf",
			label: "PDF",
			category: "text",
			extensions: ["pdf"],
			mime: "application/pdf",
			support: "metadata",
			capabilities: []
		},
		{
			id: "doc",
			label: "Word (legacy)",
			category: "text",
			extensions: ["doc"],
			mime: "application/msword",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "docx",
			label: "Word",
			category: "text",
			extensions: ["docx"],
			mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "odt",
			label: "OpenDocument Text",
			category: "text",
			extensions: ["odt"],
			mime: "application/vnd.oasis.opendocument.text",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "html",
			label: "HTML",
			category: "text",
			extensions: ["html", "htm"],
			mime: "text/html",
			support: "full",
			capabilities: ["text", "headings"]
		},
		{
			id: "xml",
			label: "XML",
			category: "text",
			extensions: ["xml"],
			mime: "application/xml",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "json",
			label: "JSON",
			category: "text",
			extensions: ["json"],
			mime: "application/json",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "csv",
			label: "CSV",
			category: "spreadsheet",
			extensions: ["csv"],
			mime: "text/csv",
			support: "full",
			capabilities: ["text", "tables"]
		},
		{
			id: "xls",
			label: "Excel (legacy)",
			category: "spreadsheet",
			extensions: ["xls"],
			mime: "application/vnd.ms-excel",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "xlsx",
			label: "Excel",
			category: "spreadsheet",
			extensions: ["xlsx", "xlsm"],
			mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "ods",
			label: "OpenDocument Spreadsheet",
			category: "spreadsheet",
			extensions: ["ods"],
			mime: "application/vnd.oasis.opendocument.spreadsheet",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "tsv",
			label: "TSV",
			category: "spreadsheet",
			extensions: ["tsv"],
			mime: "text/tab-separated-values",
			support: "full",
			capabilities: ["text", "tables"]
		},
		{
			id: "ppt",
			label: "PowerPoint (legacy)",
			category: "presentation",
			extensions: ["ppt"],
			mime: "application/vnd.ms-powerpoint",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "pptx",
			label: "PowerPoint",
			category: "presentation",
			extensions: ["pptx"],
			mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "odp",
			label: "OpenDocument Presentation",
			category: "presentation",
			extensions: ["odp"],
			mime: "application/vnd.oasis.opendocument.presentation",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "png",
			label: "PNG",
			category: "image",
			extensions: ["png"],
			mime: "image/png",
			support: "metadata",
			capabilities: ["dimensions"]
		},
		{
			id: "jpeg",
			label: "JPEG",
			category: "image",
			extensions: ["jpg", "jpeg"],
			mime: "image/jpeg",
			support: "metadata",
			capabilities: ["dimensions"]
		},
		{
			id: "webp",
			label: "WebP",
			category: "image",
			extensions: ["webp"],
			mime: "image/webp",
			support: "metadata",
			capabilities: ["dimensions"]
		},
		{
			id: "gif",
			label: "GIF",
			category: "image",
			extensions: ["gif"],
			mime: "image/gif",
			support: "metadata",
			capabilities: ["dimensions"]
		},
		{
			id: "bmp",
			label: "BMP",
			category: "image",
			extensions: ["bmp"],
			mime: "image/bmp",
			support: "metadata",
			capabilities: ["dimensions"]
		},
		{
			id: "tiff",
			label: "TIFF",
			category: "image",
			extensions: ["tif", "tiff"],
			mime: "image/tiff",
			support: "metadata",
			capabilities: []
		},
		{
			id: "svg",
			label: "SVG",
			category: "image",
			extensions: ["svg"],
			mime: "image/svg+xml",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "heic",
			label: "HEIC",
			category: "image",
			extensions: ["heic", "heif"],
			mime: "image/heic",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "wav",
			label: "WAV",
			category: "audio",
			extensions: ["wav"],
			mime: "audio/wav",
			support: "metadata",
			capabilities: []
		},
		{
			id: "mp3",
			label: "MP3",
			category: "audio",
			extensions: ["mp3"],
			mime: "audio/mpeg",
			support: "metadata",
			capabilities: []
		},
		{
			id: "aac",
			label: "AAC",
			category: "audio",
			extensions: ["aac"],
			mime: "audio/aac",
			support: "metadata",
			capabilities: []
		},
		{
			id: "m4a",
			label: "M4A",
			category: "audio",
			extensions: ["m4a"],
			mime: "audio/mp4",
			support: "metadata",
			capabilities: []
		},
		{
			id: "flac",
			label: "FLAC",
			category: "audio",
			extensions: ["flac"],
			mime: "audio/flac",
			support: "metadata",
			capabilities: []
		},
		{
			id: "ogg",
			label: "OGG",
			category: "audio",
			extensions: ["ogg"],
			mime: "audio/ogg",
			support: "metadata",
			capabilities: []
		},
		{
			id: "mp4",
			label: "MP4",
			category: "video",
			extensions: ["mp4"],
			mime: "video/mp4",
			support: "metadata",
			capabilities: []
		},
		{
			id: "mov",
			label: "QuickTime",
			category: "video",
			extensions: ["mov"],
			mime: "video/quicktime",
			support: "metadata",
			capabilities: []
		},
		{
			id: "mkv",
			label: "Matroska",
			category: "video",
			extensions: ["mkv"],
			mime: "video/x-matroska",
			support: "metadata",
			capabilities: []
		},
		{
			id: "webm",
			label: "WebM",
			category: "video",
			extensions: ["webm"],
			mime: "video/webm",
			support: "metadata",
			capabilities: []
		},
		{
			id: "avi",
			label: "AVI",
			category: "video",
			extensions: ["avi"],
			mime: "video/x-msvideo",
			support: "metadata",
			capabilities: []
		},
		{
			id: "glb",
			label: "GLB",
			category: "3d",
			extensions: ["glb"],
			mime: "model/gltf-binary",
			support: "metadata",
			capabilities: []
		},
		{
			id: "gltf",
			label: "glTF",
			category: "3d",
			extensions: ["gltf"],
			mime: "model/gltf+json",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "obj",
			label: "OBJ",
			category: "3d",
			extensions: ["obj"],
			mime: "text/plain",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "stl",
			label: "STL",
			category: "3d",
			extensions: ["stl"],
			mime: "model/stl",
			support: "metadata",
			capabilities: []
		},
		{
			id: "ply",
			label: "PLY",
			category: "3d",
			extensions: ["ply"],
			mime: "model/ply",
			support: "metadata",
			capabilities: []
		},
		{
			id: "fbx",
			label: "FBX",
			category: "3d",
			extensions: ["fbx"],
			mime: "application/octet-stream",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "usd",
			label: "USD",
			category: "3d",
			extensions: ["usd"],
			mime: "application/octet-stream",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "usdz",
			label: "USDZ",
			category: "3d",
			extensions: ["usdz"],
			mime: "application/octet-stream",
			support: "unsupported",
			capabilities: []
		},
		{
			id: "dxf",
			label: "DXF",
			category: "3d",
			extensions: ["dxf"],
			mime: "image/vnd.dxf",
			support: "metadata",
			capabilities: []
		},
		{
			id: "js",
			label: "JavaScript",
			category: "code",
			extensions: ["js"],
			mime: "text/javascript",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "ts",
			label: "TypeScript",
			category: "code",
			extensions: ["ts"],
			mime: "text/typescript",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "py",
			label: "Python",
			category: "code",
			extensions: ["py"],
			mime: "text/x-python",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "c",
			label: "C",
			category: "code",
			extensions: ["c"],
			mime: "text/x-c",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "cpp",
			label: "C++",
			category: "code",
			extensions: [
				"cpp",
				"cc",
				"hpp"
			],
			mime: "text/x-c++",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "java",
			label: "Java",
			category: "code",
			extensions: ["java"],
			mime: "text/x-java",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "rs",
			label: "Rust",
			category: "code",
			extensions: ["rs"],
			mime: "text/rust",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "m",
			label: "MATLAB/ObjC",
			category: "code",
			extensions: ["m"],
			mime: "text/x-matlab",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "ipynb",
			label: "Jupyter Notebook",
			category: "code",
			extensions: ["ipynb"],
			mime: "application/json",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "yaml",
			label: "YAML",
			category: "code",
			extensions: ["yaml", "yml"],
			mime: "application/yaml",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "toml",
			label: "TOML",
			category: "code",
			extensions: ["toml"],
			mime: "application/toml",
			support: "full",
			capabilities: ["text", "structure"]
		},
		{
			id: "sql",
			label: "SQL",
			category: "code",
			extensions: ["sql"],
			mime: "application/sql",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "log",
			label: "Log",
			category: "code",
			extensions: ["log"],
			mime: "text/plain",
			support: "full",
			capabilities: ["text"]
		},
		{
			id: "ini",
			label: "INI",
			category: "code",
			extensions: [
				"ini",
				"cfg",
				"conf"
			],
			mime: "text/plain",
			support: "full",
			capabilities: ["text", "structure"]
		}
	]);
	SIGNATURES = [
		{
			id: "png",
			at: 0,
			bytes: [
				137,
				80,
				78,
				71
			]
		},
		{
			id: "jpeg",
			at: 0,
			bytes: [
				255,
				216,
				255
			]
		},
		{
			id: "gif",
			at: 0,
			bytes: [
				71,
				73,
				70,
				56
			]
		},
		{
			id: "webp",
			at: 0,
			bytes: [
				82,
				73,
				70,
				70
			]
		},
		{
			id: "bmp",
			at: 0,
			bytes: [66, 77]
		},
		{
			id: "pdf",
			at: 0,
			bytes: [
				37,
				80,
				68,
				70
			]
		},
		{
			id: "zip",
			at: 0,
			bytes: [
				80,
				75,
				3,
				4
			]
		},
		{
			id: "mp4",
			at: 4,
			bytes: [
				102,
				116,
				121,
				112
			]
		},
		{
			id: "webm",
			at: 0,
			bytes: [
				26,
				69,
				223,
				163
			]
		},
		{
			id: "mkv",
			at: 0,
			bytes: [
				26,
				69,
				223,
				163
			]
		},
		{
			id: "ogg",
			at: 0,
			bytes: [
				79,
				103,
				103,
				83
			]
		},
		{
			id: "flac",
			at: 0,
			bytes: [
				102,
				76,
				97,
				67
			]
		},
		{
			id: "wav",
			at: 0,
			bytes: [
				82,
				73,
				70,
				70
			]
		},
		{
			id: "aac",
			at: 0,
			bytes: [255, 241]
		},
		{
			id: "m4a",
			at: 4,
			bytes: [
				102,
				116,
				121,
				112
			]
		},
		{
			id: "glb",
			at: 0,
			bytes: [
				103,
				108,
				84,
				70
			]
		},
		{
			id: "usdz",
			at: 4,
			bytes: [
				117,
				115,
				100,
				122
			]
		}
	];
}));
//#endregion
//#region src/components/DocumentsPanel.jsx
let enginePromise = null;
/** Load (and cache) the document engine as a separate chunk. */
function getEngine() {
	if (!enginePromise) enginePromise = Promise.resolve().then(() => (init_documents(), documents_exports));
	return enginePromise;
}
const supportTone = (support) => support === "full" ? "ok" : support === "metadata" ? "info" : "warn";
function formatBytes(n) {
	if (!Number.isFinite(n) || n < 0) return "—";
	if (n < 1024) return `${n} B`;
	if (n < 1048576) return `${(n / 1024).toFixed(1)} kB`;
	return `${(n / 1048576).toFixed(2)} MB`;
}
function DocumentsPanel({ docs: initialDocs = [], onDocsChange }) {
	const [docs, setDocs] = useState(initialDocs);
	const [engineReady, setEngineReady] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const inputRef = useRef(null);
	useEffect(() => {
		let alive = true;
		getEngine().then(() => {
			if (alive) setEngineReady(true);
		}).catch(() => {
			if (alive) setEngineReady(true);
		});
		return () => {
			alive = false;
		};
	}, []);
	useEffect(() => {
		if (initialDocs !== docs) setDocs(initialDocs);
	}, [initialDocs]);
	const publish = useCallback((next) => {
		setDocs(next);
		onDocsChange?.(next);
	}, [onDocsChange]);
	const ingestFiles = useCallback(async (fileList) => {
		const { ingestDocument } = await getEngine();
		const readers = Array.from(fileList).map((file) => new Promise((resolve) => {
			const reader = new FileReader();
			reader.onload = () => {
				const doc = ingestDocument({
					buffer: Buffer.from(reader.result),
					filename: file.name
				});
				resolve({
					...doc,
					kind: file.type || doc.mime
				});
			};
			reader.onerror = () => resolve({
				id: file.name,
				filename: file.name,
				label: "Read error",
				support: "unsupported",
				warnings: ["The file could not be read."],
				originalPreserved: true,
				size: 0,
				mime: "",
				text: null
			});
			reader.readAsArrayBuffer(file);
		}));
		const ingested = await Promise.all(readers);
		publish([...docs, ...ingested]);
	}, [docs, publish]);
	const onDrop = (event) => {
		event.preventDefault();
		setDragOver(false);
		if (event.dataTransfer?.files?.length) ingestFiles(event.dataTransfer.files);
	};
	const remove = (id) => publish(docs.filter((doc) => doc.id !== id));
	const referenceable = docs.filter((doc) => doc.text != null && doc.text.trim()).length;
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Panel, {
		title: "Documents",
		eyebrow: "Universal ingestion",
		actions: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("button", {
			className: "btn",
			type: "button",
			onClick: () => inputRef.current?.click(),
			children: "Upload"
		}),
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("input", {
				ref: inputRef,
				type: "file",
				multiple: true,
				className: "prompt-file-input",
				onChange: (event) => {
					if (event.target.files?.length) ingestFiles(event.target.files);
					event.target.value = "";
				},
				"aria-hidden": "true",
				tabIndex: -1
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
				className: `documents-drop${dragOver ? " over" : ""}`,
				onDragOver: (event) => {
					event.preventDefault();
					setDragOver(true);
				},
				onDragLeave: () => setDragOver(false),
				onDrop,
				onClick: () => inputRef.current?.click(),
				role: "button",
				tabIndex: 0,
				onKeyDown: (event) => {
					if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
				},
				children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: "Drop files or click to upload" }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
					className: "small muted",
					children: engineReady ? "Identified by content, parsed where a parser exists, never overwritten." : "Preparing ingestion…"
				})]
			}),
			docs.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(import_jsx_runtime$3.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
				className: "row",
				style: {
					margin: "10px 0",
					flexWrap: "wrap"
				},
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Chip, {
						tone: "info",
						children: [docs.length, " files"]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Chip, {
						tone: "ok",
						children: [referenceable, " referenceable"]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Chip, {
						tone: "warn",
						children: [docs.length - referenceable, " metadata / unsupported"]
					})
				]
			}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
				className: "documents-list",
				children: docs.map((doc) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("article", {
					className: "document-item",
					"data-support": doc.support,
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
							className: "row between",
							children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row",
								style: { gap: 8 },
								children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: doc.filename }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Chip, {
									tone: supportTone(doc.support),
									dot: false,
									children: doc.label
								})]
							}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row",
								style: { gap: 8 },
								children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("small", {
									className: "muted",
									children: formatBytes(doc.size)
								}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("button", {
									className: "btn ghost small",
									type: "button",
									onClick: () => remove(doc.id),
									children: "Remove"
								})]
							})]
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
							className: "row small muted",
							style: {
								gap: 8,
								flexWrap: "wrap",
								marginTop: 4
							},
							children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", { children: doc.mime }), doc.dimensions ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", { children: [
								"· ",
								doc.dimensions.width,
								"×",
								doc.dimensions.height,
								"px"
							] }) : null]
						}),
						doc.warnings?.map((warning, i) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", {
							className: "small",
							style: {
								color: "var(--coral-strong)",
								margin: "4px 0 0"
							},
							children: warning
						}, i)),
						doc.text != null ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
							className: "small document-preview",
							children: [doc.text.replace(/\s+/g, " ").trim().slice(0, 240) || "(empty)", doc.text.replace(/\s+/g, " ").trim().length > 240 ? "…" : ""]
						}) : null,
						doc.support === "full" && doc.text != null && doc.text.trim() ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
							className: "small",
							style: {
								color: "var(--accent-strong)",
								margin: "4px 0 0"
							},
							children: [
								"Referenceable — use @",
								doc.filename.replace(/\.[^.]+$/, ""),
								" in a prompt."
							]
						}) : null
					]
				}, doc.id))
			})] }) : /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(EmptyState, {
				title: "No documents yet",
				children: "Upload a file to ingest it. Supported formats are parsed; others are identified and reported honestly."
			})
		]
	});
}
//#endregion
//#region src/geometry.js
/**
* A unit box geometry centred at the origin. Six faces, two triangles each —
* 36 vertices in a flat WebGL-style buffer ([x0,y0,z0, x1,y1,z1, ...]).
*/
function boxGeometry(half = 1) {
	const h = half;
	const v = [];
	const face = (a, b, c, d) => {
		v.push(...a, ...b, ...c, ...a, ...c, ...d);
	};
	face([
		-h,
		-h,
		h
	], [
		h,
		-h,
		h
	], [
		h,
		h,
		h
	], [
		-h,
		h,
		h
	]);
	face([
		-h,
		-h,
		-h
	], [
		-h,
		h,
		-h
	], [
		h,
		h,
		-h
	], [
		h,
		-h,
		-h
	]);
	face([
		-h,
		-h,
		-h
	], [
		-h,
		-h,
		h
	], [
		-h,
		h,
		h
	], [
		-h,
		h,
		-h
	]);
	face([
		h,
		-h,
		-h
	], [
		h,
		h,
		-h
	], [
		h,
		h,
		h
	], [
		h,
		-h,
		h
	]);
	face([
		-h,
		h,
		-h
	], [
		-h,
		h,
		h
	], [
		h,
		h,
		h
	], [
		h,
		h,
		-h
	]);
	face([
		-h,
		-h,
		-h
	], [
		h,
		-h,
		-h
	], [
		h,
		-h,
		h
	], [
		-h,
		-h,
		h
	]);
	return {
		vertices: v,
		indices: Array.from({ length: 36 }, (_, i) => i)
	};
}
var init_geometry = __esmMin((() => {}));
//#endregion
//#region src/history.js
init_geometry();
const DEFAULT_LIMIT = 100;
/**
* Defensively clone a state value before it enters the history stacks, so
* a later external mutation of the caller's object cannot corrupt an entry
* already stored in the past. Falls back to the original value if it cannot
* be cloned (a non-cloneable value is better stored than dropped).
*/
function cloneState(state) {
	if (state === null || typeof state !== "object") return state;
	try {
		return structuredClone(state);
	} catch {
		return state;
	}
}
/**
* Create a fresh history store.
*
* @param {object} [options]
* @param {number} [options.limit] maximum retained entries (default 100)
* @param {any} [options.initial] an initial present state to seed the
*   history with, so the first render already has a value to show.
*/
function createHistory({ limit = DEFAULT_LIMIT, initial = null } = {}) {
	return {
		limit,
		past: [],
		present: initial === null ? null : cloneState(initial),
		future: []
	};
}
/**
* Commit a new state, pushing the previous present state onto the past
* stack and clearing the future (a new edit after undo discards redo).
*
* @returns {object} the updated history
*/
function commit(history, nextState, label = "edit") {
	if (history.present === null) return {
		...history,
		present: cloneState(nextState)
	};
	const past = [...history.past, {
		state: cloneState(history.present),
		label
	}].slice(-history.limit);
	return {
		...history,
		past,
		present: cloneState(nextState),
		future: []
	};
}
/**
* Undo: move the present state to the future stack and restore the most
* recent past state. Returns the restored state, or null if nothing to undo.
*/
function undo(history) {
	if (!history.past.length) return {
		history,
		state: null
	};
	const previous = history.past[history.past.length - 1];
	const past = history.past.slice(0, -1);
	const future = [{
		state: cloneState(history.present),
		label: previous.label
	}, ...history.future].slice(0, history.limit);
	return {
		history: {
			...history,
			past,
			present: previous.state,
			future
		},
		state: previous.state
	};
}
/**
* Redo: move the present state to the past stack and restore the most
* recent future state. Returns the restored state, or null if nothing to redo.
*/
function redo(history) {
	if (!history.future.length) return {
		history,
		state: null
	};
	const next = history.future[0];
	const future = history.future.slice(1);
	const past = [...history.past, {
		state: cloneState(history.present),
		label: next.label
	}].slice(-history.limit);
	return {
		history: {
			...history,
			past,
			present: next.state,
			future
		},
		state: next.state
	};
}
/** Whether undo is available. */
function canUndo(history) {
	return history.past.length > 0;
}
/** Whether redo is available. */
function canRedo(history) {
	return history.future.length > 0;
}
/** The current state. */
function current(history) {
	return history.present;
}
//#endregion
//#region src/mention-context.js
const KLYVARON_TIERS = [
	"lite",
	"pro",
	"max"
];
const labelFor = (tier) => `Klyvaron-${tier[0].toUpperCase()}${tier.slice(1)}`;
const WORKSPACES = [
	{
		id: "image",
		label: "Image",
		kind: "workspace",
		description: "Image Studio"
	},
	{
		id: "video",
		label: "Video",
		kind: "workspace",
		description: "Video Studio"
	},
	{
		id: "chat",
		label: "Chat",
		kind: "workspace",
		description: "Conversation"
	}
];
/** The Klyvaron model tiers, with image/video variants per workspace. */
function modelMentions(workspace) {
	const imageModels = KLYVARON_TIERS.map((tier) => ({
		id: `klyvaron-${tier}-image`,
		label: labelFor(tier),
		kind: "model",
		description: `Klyvaron ${tier} image engine`
	}));
	const videoModels = KLYVARON_TIERS.map((tier) => ({
		id: `klyvaron-${tier}-video`,
		label: labelFor(tier),
		kind: "model",
		description: `Klyvaron ${tier} video engine`
	}));
	if (workspace === "image") return imageModels;
	if (workspace === "video") return videoModels;
	return [...imageModels, ...videoModels];
}
/** Tool/capability mentions. Only those that exist are offered. */
function toolMentions(workspace, { pluginsEnabled, mcpEnabled } = {}) {
	const tools = [
		{
			id: "files",
			label: "Files",
			kind: "tool",
			description: "Uploaded documents & assets"
		},
		{
			id: "assets",
			label: "Assets",
			kind: "tool",
			description: "Saved scene assets"
		},
		{
			id: "render",
			label: "Render",
			kind: "tool",
			description: "Render the current scene"
		}
	];
	if (workspace === "video") tools.push({
		id: "timeline",
		label: "Timeline",
		kind: "tool",
		description: "Video timeline"
	});
	if (pluginsEnabled) tools.push({
		id: "plugins",
		label: "Plugins",
		kind: "tool",
		description: "Installed plugins"
	});
	if (mcpEnabled) tools.push({
		id: "mcp",
		label: "MCP",
		kind: "tool",
		description: "MCP servers & tools"
	});
	return tools;
}
/**
* Build the mention context for a workspace from runtime state.
*
* @param {'chat'|'image'|'video'|'documents'} workspace
* @param {object} [state]
* @param {boolean} [state.pluginsEnabled]
* @param {boolean} [state.mcpEnabled]
* @param {Array}  [state.services] connected services [{id,label,connected}]
* @param {Array}  [state.files]     available files/documents [{id,label,description}]
* @returns {object} the context object for buildSuggestionSet
*/
function buildMentionContext(workspace, state = {}) {
	const { pluginsEnabled = false, mcpEnabled = false, services = [], files = [] } = state;
	const workspaces = WORKSPACES.filter((entry) => workspace === "documents" || entry.id !== workspace).map((entry) => ({ ...entry }));
	if (workspace === "documents") workspaces.push({
		id: "documents",
		label: "Documents",
		kind: "workspace",
		description: "Document workspace"
	});
	const resources = files.map((file) => ({
		id: file.id,
		label: file.label,
		kind: "resource",
		description: file.description ?? ""
	}));
	const connected = services.filter((service) => service.connected).map((service) => ({
		id: service.id,
		label: service.label,
		kind: "service",
		description: service.description ?? "Connected integration"
	}));
	return {
		workspaces,
		models: modelMentions(workspace),
		tools: toolMentions(workspace, {
			pluginsEnabled,
			mcpEnabled
		}),
		resources,
		services: connected
	};
}
//#endregion
//#region src/scene.js
/**
* Remove an object from a scene by id.
*/
function removeObject(scene, objectId) {
	return scene.filter((object) => object.id !== objectId);
}
/**
* Toggle an object's visibility. A hidden object is not rendered or picked.
*/
function toggleVisibility(scene, objectId) {
	return scene.map((object) => object.id === objectId ? {
		...object,
		visible: !object.visible
	} : object);
}
/**
* Toggle an object's lock. A locked object cannot be transformed or deleted.
*/
function toggleLock$1(scene, objectId) {
	return scene.map((object) => object.id === objectId ? {
		...object,
		locked: !object.locked
	} : object);
}
/**
* Duplicate an object with a new id and a small offset, returning the new
* object. Used by the "Duplicate" secondary action.
*/
function duplicateObject(object, offset = [
	1,
	0,
	0
]) {
	return {
		...object,
		id: nextObjectId(),
		name: `${object.name} copy`,
		transform: {
			position: [
				object.transform.position[0] + offset[0],
				object.transform.position[1] + offset[1],
				object.transform.position[2] + offset[2]
			],
			rotation: [...object.transform.rotation],
			scale: [...object.transform.scale]
		},
		visible: true,
		locked: false
	};
}
/**
* Delete an object, refusing if it is locked. Returns { scene, error }.
*/
function deleteObject(scene, objectId) {
	const object = scene.find((o) => o.id === objectId);
	if (object?.locked) return {
		scene,
		error: `"${object.name}" is locked and cannot be deleted.`
	};
	return {
		scene: removeObject(scene, objectId),
		error: null
	};
}
/**
* Summary statistics for a scene, used by the layers panel header.
*/
function sceneStats(scene) {
	return {
		total: scene.length,
		visible: scene.filter((o) => o.visible).length,
		locked: scene.filter((o) => o.locked).length
	};
}
var uid$1, nextObjectId;
var init_scene = __esmMin((() => {
	uid$1 = 0;
	nextObjectId = () => `object-${++uid$1}`;
}));
//#endregion
//#region src/components/LayersPanel.jsx
var LayersPanel_exports = /* @__PURE__ */ __exportAll({ LayersPanel: () => LayersPanel$1 });
function LayersPanel$1({ scene, onSceneChange, selectedId, onSelect }) {
	const stats = sceneStats(scene);
	const handleVisibility = (object) => {
		onSceneChange(toggleVisibility(scene, object.id));
	};
	const handleLock = (object) => {
		onSceneChange(toggleLock$1(scene, object.id));
	};
	const handleDuplicate = (object) => {
		onSceneChange([...scene, duplicateObject(object)]);
	};
	const handleDelete = (object) => {
		const { scene: next, error } = deleteObject(scene, object.id);
		if (error) return error;
		if (selectedId === object.id) onSelect?.(null);
		onSceneChange(next);
		return null;
	};
	return /* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("div", {
		className: "layers-panel",
		children: [/* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("div", {
			className: "layers-header",
			children: [/* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("span", {
				className: "layers-title",
				children: "Objects"
			}), /* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("span", {
				className: "layers-stats",
				children: [
					stats.visible,
					"/",
					stats.total,
					" visible · ",
					stats.locked,
					" locked"
				]
			})]
		}), /* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("ul", {
			className: "layers-list",
			role: "list",
			children: [scene.map((object) => /* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("li", {
				className: `layers-item ${selectedId === object.id ? "is-selected" : ""} ${object.visible ? "" : "is-hidden"}`,
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("button", {
						type: "button",
						className: "layers-eye",
						"aria-label": object.visible ? `Hide ${object.name}` : `Show ${object.name}`,
						"aria-pressed": !object.visible,
						onClick: () => handleVisibility(object),
						children: object.visible ? "👁" : "—"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("button", {
						type: "button",
						className: "layers-lock",
						"aria-label": object.locked ? `Unlock ${object.name}` : `Lock ${object.name}`,
						"aria-pressed": object.locked,
						onClick: () => handleLock(object),
						children: object.locked ? "🔒" : "🔓"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("button", {
						type: "button",
						className: "layers-name",
						onClick: () => onSelect?.(object.id),
						title: object.name,
						children: object.name
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$2.jsxs)("div", {
						className: "layers-actions",
						children: [/* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("button", {
							type: "button",
							className: "btn small ghost",
							onClick: () => handleDuplicate(object),
							title: `Duplicate ${object.name}`,
							children: "Duplicate"
						}), /* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("button", {
							type: "button",
							className: "btn small ghost",
							onClick: () => handleDelete(object),
							disabled: object.locked,
							title: object.locked ? "Locked — cannot delete" : `Delete ${object.name}`,
							children: "Delete"
						})]
					})
				]
			}, object.id)), scene.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime$2.jsx)("li", {
				className: "layers-empty",
				children: "No objects in the scene."
			}) : null]
		})]
	});
}
var import_jsx_runtime$2;
var init_LayersPanel = __esmMin((() => {
	init_scene();
	import_jsx_runtime$2 = require_jsx_runtime();
}));
//#endregion
//#region src/viewport.js
function sub(a, b) {
	return [
		a[0] - b[0],
		a[1] - b[1],
		a[2] - b[2]
	];
}
function add(a, b) {
	return [
		a[0] + b[0],
		a[1] + b[1],
		a[2] + b[2]
	];
}
function dot(a, b) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a, b) {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0]
	];
}
function length(a) {
	return Math.hypot(a[0], a[1], a[2]);
}
function normalize(a) {
	const len = length(a) || 1;
	return [
		a[0] / len,
		a[1] / len,
		a[2] / len
	];
}
/**
* Build an orbit camera from spherical coordinates around a target.
*
* @param {object} s a spherical camera state
* @param {number} s.yaw    horizontal angle (radians)
* @param {number} s.pitch  vertical angle (radians, clamped to avoid gimbal flip)
* @param {number} s.distance distance from the target
* @param {[number,number,number]} s.target the point the camera orbits
* @returns {{position, forward, up, right, target, yaw, pitch, distance}}
*/
function cameraFromSpherical(s) {
	const yaw = s.yaw ?? 0;
	const pitch = Math.max(-Math.PI / 2 + .001, Math.min(Math.PI / 2 - .001, s.pitch ?? 0));
	const distance = Math.max(.1, s.distance ?? 10);
	const target = s.target ?? [
		0,
		0,
		0
	];
	const position = add(target, [
		Math.cos(pitch) * Math.sin(yaw) * distance,
		Math.sin(pitch) * distance,
		Math.cos(pitch) * Math.cos(yaw) * distance
	]);
	const forward = normalize(sub(target, position));
	const right = normalize(cross([
		0,
		1,
		0
	], forward));
	return {
		position,
		forward,
		up: cross(forward, right),
		right,
		target,
		yaw,
		pitch,
		distance
	};
}
/**
* Project a world point through a camera to screen coordinates.
*
* @param {[number,number,number]} point world point
* @param {object} camera from cameraFromSpherical
* @param {number} width viewport width in pixels
* @param {number} height viewport height in pixels
* @param {number} [fovDeg] vertical field of view (default 55)
* @returns {{x, y, depth}|null} screen coords and camera-space depth, or null if behind the camera
*/
function projectPoint(point, camera, width, height, fovDeg = 55) {
	const rel = sub(point, camera.position);
	const cz = dot(rel, camera.forward);
	if (cz <= .01) return null;
	const cx = dot(rel, camera.right);
	const cy = dot(rel, camera.up);
	const focal = 1 / Math.tan(fovDeg * Math.PI / 180 / 2);
	const ndcX = cx * focal / cz;
	const ndcY = cy * focal / cz;
	return {
		x: (ndcX * .5 + .5) * width,
		y: (1 - (ndcY * .5 + .5)) * height,
		depth: cz
	};
}
/**
* The axis-aligned bounding box of a set of world points.
*
* Accepts either an array of [x,y,z] points or a flat vertex buffer
* ([x0,y0,z0, x1,y1,z1, ...]) as produced by the geometry generators.
*/
function boundingBox(points) {
	if (!points || points.length === 0) return null;
	const flat = typeof points[0] === "number";
	const min = [
		Infinity,
		Infinity,
		Infinity
	];
	const max = [
		-Infinity,
		-Infinity,
		-Infinity
	];
	if (flat) for (let i = 0; i < points.length; i += 3) for (let c = 0; c < 3; c++) {
		min[c] = Math.min(min[c], points[i + c]);
		max[c] = Math.max(max[c], points[i + c]);
	}
	else for (const p of points) for (let i = 0; i < 3; i++) {
		min[i] = Math.min(min[i], p[i]);
		max[i] = Math.max(max[i], p[i]);
	}
	return {
		min,
		max,
		center: [
			(min[0] + max[0]) / 2,
			(min[1] + max[1]) / 2,
			(min[2] + max[2]) / 2
		]
	};
}
/**
* Pick the nearest visible, unlocked object whose projected bounding-circle
* centre is within `threshold` pixels of the screen point.
*
* @param {Array} objects scene objects [{id, transform, geometry, visible, locked}]
* @param {{x,y}} screen
* @param {object} camera
* @param {number} width
* @param {number} height
* @param {number} [threshold] pixel radius (default 24)
* @returns {number} the picked object index, or -1
*/
function pickObject(objects, screen, camera, width, height, threshold = 24) {
	let best = -1;
	let bestDepth = Infinity;
	for (let i = 0; i < objects.length; i++) {
		const object = objects[i];
		if (object.visible === false || object.locked) continue;
		const vertices = object.geometry?.vertices;
		if (!vertices || vertices.length === 0) continue;
		const box = boundingBox(transformVertices(vertices, object.transform ?? {}));
		if (!box) continue;
		const projected = projectPoint(box.center, camera, width, height);
		if (!projected) continue;
		const dx = projected.x - screen.x;
		const dy = projected.y - screen.y;
		if (Math.hypot(dx, dy) > threshold) continue;
		if (projected.depth < bestDepth) {
			bestDepth = projected.depth;
			best = i;
		}
	}
	return best;
}
/** Apply a transform (position/rotation degrees/scale) to a flat vertex list. */
function transformVertices(vertices, transform) {
	const position = transform.position ?? [
		0,
		0,
		0
	];
	const rotation = transform.rotation ?? [
		0,
		0,
		0
	];
	const scaleVec = transform.scale ?? [
		1,
		1,
		1
	];
	const [rx, ry, rz] = rotation.map((d) => d * Math.PI / 180);
	const crx = Math.cos(rx), srx = Math.sin(rx);
	const cry = Math.cos(ry), sry = Math.sin(ry);
	const crz = Math.cos(rz), srz = Math.sin(rz);
	const out = [];
	for (let i = 0; i < vertices.length; i += 3) {
		let x = vertices[i] * scaleVec[0];
		let y = vertices[i + 1] * scaleVec[1];
		let z = vertices[i + 2] * scaleVec[2];
		const x1 = x * crz - y * srz;
		const y1 = x * srz + y * crz;
		const y2 = y1 * crx - z * srx;
		const z2 = y1 * srx + z * crx;
		const x3 = x1 * cry + z2 * sry;
		const z3 = -x1 * sry + z2 * cry;
		out.push(x3 + position[0], y2 + position[1], z3 + position[2]);
	}
	return out;
}
/**
* Apply a gizmo drag to an object's transform.
*
* @param {object} transform the current transform {position, rotation, scale}
* @param {'move'|'rotate'|'scale'} mode
* @param {[number,number,number]} delta the world-space drag delta
* @returns {object} a new transform
*/
function applyGizmo(transform, mode, delta) {
	const next = {
		position: [...transform.position ?? [
			0,
			0,
			0
		]],
		rotation: [...transform.rotation ?? [
			0,
			0,
			0
		]],
		scale: [...transform.scale ?? [
			1,
			1,
			1
		]]
	};
	if (mode === "move") next.position = add(next.position, delta);
	else if (mode === "rotate") {
		next.rotation[1] = (next.rotation[1] ?? 0) + delta[0] * 180 / Math.PI;
		next.rotation[0] = (next.rotation[0] ?? 0) - delta[1] * 180 / Math.PI;
	} else if (mode === "scale") next.scale = next.scale.map((s, i) => Math.max(.01, s * (1 + delta[i])));
	return next;
}
/** Generate a world-space grid of lines at y=0. */
function worldGrid(size = 20, divisions = 20) {
	const lines = [];
	const step = size / divisions;
	for (let i = 0; i < divisions; i++) {
		const pos = (i - (divisions - 1) / 2) * step;
		lines.push({
			a: [
				-size / 2,
				0,
				pos
			],
			b: [
				size / 2,
				0,
				pos
			]
		});
		lines.push({
			a: [
				pos,
				0,
				-size / 2
			],
			b: [
				pos,
				0,
				size / 2
			]
		});
	}
	return lines;
}
/** The three world axes as line segments. */
function worldAxes(length = 6) {
	return [
		{
			a: [
				0,
				0,
				0
			],
			b: [
				length,
				0,
				0
			],
			color: "#e98066"
		},
		{
			a: [
				0,
				0,
				0
			],
			b: [
				0,
				length,
				0
			],
			color: "#62bde8"
		},
		{
			a: [
				0,
				0,
				0
			],
			b: [
				0,
				0,
				length
			],
			color: "#73dfb4"
		}
	];
}
var init_viewport = __esmMin((() => {}));
//#endregion
//#region src/components/Viewport3D.jsx
var Viewport3D_exports = /* @__PURE__ */ __exportAll({ Viewport3D: () => Viewport3D });
function Viewport3D({ scene, onSceneChange, onCommit, mode, onModeChange, showGrid = true, showAxes = true }) {
	const canvasRef = useRef(null);
	const sceneRef = useRef(scene);
	const cameraRef = useRef({
		yaw: .6,
		pitch: .45,
		distance: 10,
		target: [
			0,
			1,
			0
		]
	});
	const modeRef = useRef(mode);
	const [selected, setSelected] = useState(scene[0]?.id ?? null);
	const [showGridState, setShowGridState] = useState(showGrid);
	const [showAxesState, setShowAxesState] = useState(showAxes);
	const dragRef = useRef(null);
	const dirtyRef = useRef(false);
	const sizeRef = useRef({
		width: 640,
		height: 420
	});
	useEffect(() => {
		sceneRef.current = scene;
	}, [scene]);
	useEffect(() => {
		modeRef.current = mode;
	}, [mode]);
	useEffect(() => {
		setShowGridState(showGrid);
	}, [showGrid]);
	useEffect(() => {
		setShowAxesState(showAxes);
	}, [showAxes]);
	const camera = cameraRef.current;
	const cam = () => cameraFromSpherical(cameraRef.current);
	const render = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		const { width, height } = sizeRef.current;
		canvas.width = width;
		canvas.height = height;
		ctx.clearRect(0, 0, width, height);
		const view = cam();
		const light = [
			.4,
			.9,
			.6
		];
		const projectScene = (object) => {
			const world = transformVertices(object.geometry.vertices, object.transform);
			const center = transformVertices([
				0,
				0,
				0
			], object.transform);
			const up = [
				0,
				1,
				0
			];
			const dotp = up[0] * light[0] + up[1] * light[1] + up[2] * light[2];
			const shade = .45 + Math.max(0, dotp) * .55;
			return {
				screen: projectPoint(center, view, width, height),
				shade,
				world
			};
		};
		if (showGridState) {
			ctx.strokeStyle = "rgba(127,127,127,0.22)";
			ctx.lineWidth = 1;
			for (const line of worldGrid(24, 24)) {
				const a = projectPoint(line.a, view, width, height);
				const b = projectPoint(line.b, view, width, height);
				if (!a || !b) continue;
				ctx.beginPath();
				ctx.moveTo(a.x, a.y);
				ctx.lineTo(b.x, b.y);
				ctx.stroke();
			}
		}
		if (showAxesState) for (const axis of worldAxes(6)) {
			const a = projectPoint(axis.a, view, width, height);
			const b = projectPoint(axis.b, view, width, height);
			if (!a || !b) continue;
			ctx.strokeStyle = axis.color;
			ctx.lineWidth = 2;
			ctx.beginPath();
			ctx.moveTo(a.x, a.y);
			ctx.lineTo(b.x, b.y);
			ctx.stroke();
		}
		const drawn = sceneRef.current.filter((o) => o.visible).map((o) => {
			const { screen, shade } = projectScene(o);
			return {
				object: o,
				screen,
				shade
			};
		}).filter((o) => o.screen).sort((a, b) => b.screen.depth - a.screen.depth);
		for (const { object, screen, shade } of drawn) {
			const isSelected = object.id === selected;
			ctx.fillStyle = isSelected ? "rgba(98,189,232,0.95)" : shade < .6 ? "rgba(120,120,135,0.9)" : "rgba(180,180,195,0.92)";
			ctx.strokeStyle = isSelected ? "#ffffff" : "rgba(40,40,50,0.6)";
			ctx.lineWidth = isSelected ? 2 : 1;
			const r = Math.max(28, Math.min(width, height) * .12);
			ctx.beginPath();
			ctx.rect(screen.x - r, screen.y - r, r * 2, r * 2);
			ctx.fill();
			ctx.stroke();
			ctx.fillStyle = "rgba(255,255,255,0.9)";
			ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
			ctx.fillText(object.name, screen.x - r, screen.y - r - 6);
		}
		const selectedObject = sceneRef.current.find((o) => o.id === selected);
		if (selectedObject && selectedObject.visible && selectedObject.locked === false) {
			const { screen } = projectScene(selectedObject);
			if (screen) {
				const gizmoColor = modeRef.current === "move" ? "#62bde8" : modeRef.current === "rotate" ? "#e98066" : "#73dfb4";
				const size = 18;
				for (const axis of [[
					1,
					0,
					size,
					0
				], [
					0,
					1,
					size,
					0
				]]) {
					ctx.strokeStyle = gizmoColor;
					ctx.lineWidth = 3;
					ctx.beginPath();
					ctx.moveTo(screen.x, screen.y);
					ctx.lineTo(screen.x + axis[2], screen.y + axis[3]);
					ctx.stroke();
				}
				ctx.beginPath();
				ctx.arc(screen.x + size, screen.y, 4, 0, Math.PI * 2);
				ctx.fillStyle = gizmoColor;
				ctx.fill();
			}
		}
	}, [
		selected,
		showGridState,
		showAxesState
	]);
	useEffect(() => {
		render();
	}, [
		render,
		scene,
		camera
	]);
	useEffect(() => {
		render();
	}, [scene]);
	const updateCamera = useCallback((next) => {
		Object.assign(cameraRef.current, next);
		render();
	}, [render]);
	const handlePointerDown = useCallback((event) => {
		const rect = canvasRef.current.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		const scene = sceneRef.current;
		const cam = cam();
		const hit = pickObject(scene, {
			x,
			y
		}, cam, sizeRef.current.width, sizeRef.current.height, 28);
		if (hit >= 0) {
			const object = scene[hit];
			setSelected(object.id);
			dirtyRef.current = false;
			dragRef.current = {
				type: "gizmo",
				lastX: x,
				lastY: y,
				object
			};
		} else {
			setSelected(null);
			dragRef.current = {
				type: "orbit",
				lastX: x,
				lastY: y
			};
		}
	}, [cam]);
	const handlePointerMove = useCallback((event) => {
		const drag = dragRef.current;
		if (!drag) return;
		const rect = canvasRef.current.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const y = event.clientY - rect.top;
		if (drag.type === "orbit") {
			const dx = x - drag.lastX;
			const dy = y - drag.lastY;
			drag.lastX = x;
			drag.lastY = y;
			updateCamera({
				yaw: cameraRef.current.yaw - dx * .01,
				pitch: cameraRef.current.pitch - dy * .01
			});
		} else if (drag.type === "gizmo") {
			const dx = x - drag.lastX;
			const dy = y - drag.lastY;
			drag.lastX = x;
			drag.lastY = y;
			const mode = modeRef.current;
			const scene = sceneRef.current.map((o) => o.id === drag.object.id ? {
				...o,
				transform: applyGizmo(o.transform, mode, [
					dx * .02,
					dy * .02,
					0
				])
			} : o);
			sceneRef.current = scene;
			onSceneChange?.(scene);
			dirtyRef.current = true;
			render();
		}
	}, [
		updateCamera,
		onSceneChange,
		render
	]);
	const handlePointerUp = useCallback(() => {
		if (dirtyRef.current) {
			dirtyRef.current = false;
			onCommit?.();
		}
		dragRef.current = null;
	}, [onCommit]);
	const handleWheel = useCallback((event) => {
		event.preventDefault();
		const factor = event.deltaY < 0 ? .9 : 1.1;
		updateCamera({ distance: Math.max(2, Math.min(60, cameraRef.current.distance * factor)) });
	}, [updateCamera]);
	const exportRender = useCallback(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		render();
		const dataUrl = canvas.toDataURL("image/png");
		const link = document.createElement("a");
		link.href = dataUrl;
		link.download = `klyvaron-scene-${Date.now()}.png`;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	}, [render]);
	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || typeof ResizeObserver === "undefined") return void 0;
		const ro = new ResizeObserver((entries) => {
			const rect = entries[0].contentRect;
			sizeRef.current = {
				width: Math.max(1, rect.width),
				height: Math.max(1, rect.height)
			};
			render();
		});
		ro.observe(canvas);
		return () => ro.disconnect();
	}, [render]);
	useEffect(() => {
		const onKey = (event) => {
			if (event.target.tagName === "TEXTAREA" || event.target.tagName === "INPUT") return;
			const step = event.shiftKey ? .15 : 1;
			if (event.key === "ArrowLeft") updateCamera({ yaw: cameraRef.current.yaw - .05 * step });
			if (event.key === "ArrowRight") updateCamera({ yaw: cameraRef.current.yaw + .05 * step });
			if (event.key === "ArrowUp") updateCamera({ pitch: cameraRef.current.pitch - .05 * step });
			if (event.key === "ArrowDown") updateCamera({ pitch: cameraRef.current.pitch + .05 * step });
			if (event.key === "0" || event.key === "Home") updateCamera({
				yaw: .6,
				pitch: .45,
				distance: 10
			});
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [updateCamera]);
	const selectedObject = scene.find((o) => o.id === selected);
	return /* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("div", {
		className: "viewport3d",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("canvas", {
				ref: canvasRef,
				className: "viewport3d-canvas",
				onPointerDown: handlePointerDown,
				onPointerMove: handlePointerMove,
				onPointerUp: handlePointerUp,
				onPointerLeave: handlePointerUp,
				onWheel: handleWheel,
				"aria-label": "3D viewport — drag to orbit, scroll to zoom"
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("div", {
				className: "viewport3d-toolbar",
				children: [/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("div", {
					className: "viewport3d-tools",
					role: "group",
					"aria-label": "Transform tools",
					children: GIZMO_MODES.map((m) => /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("button", {
						type: "button",
						className: `btn view-tool ${mode === m ? "is-active" : ""}`,
						"aria-pressed": mode === m,
						title: `${m[0].toUpperCase()}${m.slice(1)} transform`,
						onClick: () => onModeChange?.(m),
						children: /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("span", {
							"aria-hidden": "true",
							children: m[0].toUpperCase()
						})
					}, m))
				}), /* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("div", {
					className: "viewport3d-view",
					role: "group",
					"aria-label": "View controls",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("button", {
							type: "button",
							className: "btn view-tool",
							title: "Reset camera",
							onClick: () => updateCamera({
								yaw: .6,
								pitch: .45,
								distance: 10
							}),
							children: "Reset"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("button", {
							type: "button",
							className: "btn view-tool",
							"aria-pressed": showGridState,
							onClick: () => setShowGridState((v) => !v),
							children: "Grid"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("button", {
							type: "button",
							className: "btn view-tool",
							"aria-pressed": showAxesState,
							onClick: () => setShowAxesState((v) => !v),
							children: "Axes"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("button", {
							type: "button",
							className: "btn view-tool",
							title: "Export the current render as a PNG",
							onClick: exportRender,
							children: "Export"
						})
					]
				})]
			}),
			selectedObject ? /* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("div", {
				className: "viewport3d-inspector",
				children: [/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("div", {
					className: "viewport3d-name",
					children: selectedObject.name
				}), /* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("div", {
					className: "viewport3d-transforms",
					children: [
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("label", { children: [/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("span", { children: "Position" }), selectedObject.transform.position.map((v, i) => /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("input", {
							type: "number",
							className: "viewport3d-input",
							value: Number(v.toFixed(2)),
							step: "0.1",
							"aria-label": `${selectedObject.name} position ${[
								"x",
								"y",
								"z"
							][i]}`,
							onChange: (event) => updateObjectTransform(selectedObject, { position: setComponent(selectedObject.transform.position, i, event.target.value) })
						}, i))] }),
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("label", { children: [/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("span", { children: "Rotation" }), selectedObject.transform.rotation.map((v, i) => /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("input", {
							type: "number",
							className: "viewport3d-input",
							value: Number(v.toFixed(1)),
							step: "1",
							"aria-label": `${selectedObject.name} rotation ${[
								"x",
								"y",
								"z"
							][i]}`,
							onChange: (event) => updateObjectTransform(selectedObject, { rotation: setComponent(selectedObject.transform.rotation, i, event.target.value) })
						}, i))] }),
						/* @__PURE__ */ (0, import_jsx_runtime$1.jsxs)("label", { children: [/* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("span", { children: "Scale" }), selectedObject.transform.scale.map((v, i) => /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("input", {
							type: "number",
							className: "viewport3d-input",
							value: Number(v.toFixed(2)),
							step: "0.1",
							min: "0.01",
							"aria-label": `${selectedObject.name} scale ${[
								"x",
								"y",
								"z"
							][i]}`,
							onChange: (event) => updateObjectTransform(selectedObject, { scale: setComponent(selectedObject.transform.scale, i, Math.max(.01, Number(event.target.value))) })
						}, i))] })
					]
				})]
			}) : /* @__PURE__ */ (0, import_jsx_runtime$1.jsx)("div", {
				className: "viewport3d-empty",
				children: "Drag the scene to orbit · scroll to zoom · click an object to select"
			})
		]
	});
	function updateObjectTransform(object, patch) {
		const next = scene.map((o) => o.id === object.id ? {
			...o,
			transform: {
				...o.transform,
				...patch
			}
		} : o);
		onSceneChange?.(next);
		onCommit?.(next);
	}
}
function setComponent(vec, index, value) {
	const n = Number(value);
	const clamped = Number.isFinite(n) ? n : vec[index];
	return [
		vec[0],
		vec[1],
		vec[2]
	].map((v, i) => i === index ? clamped : v);
}
var import_jsx_runtime$1, idCounter, nextId$1, GIZMO_MODES;
var init_Viewport3D = __esmMin((() => {
	init_viewport();
	import_jsx_runtime$1 = require_jsx_runtime();
	idCounter = 0;
	nextId$1 = () => `object-${++idCounter}`;
	nextId$1(), boxGeometry(1);
	GIZMO_MODES = [
		"move",
		"rotate",
		"scale"
	];
}));
//#endregion
//#region src/document-generation.js
var document_generation_exports = /* @__PURE__ */ __exportAll({
	MAX_REFERENCE_CHARS: () => MAX_REFERENCE_CHARS,
	buildGenerationRequest: () => buildGenerationRequest,
	buildReference: () => buildReference,
	buildReferences: () => buildReferences,
	referencedDocumentIds: () => referencedDocumentIds
});
/**
* Build a reference from a parsed document.
*
* Returns null when the document is not referenceable — a binary format the
* parser cannot read, a document with no extractable text, or one the user
* did not explicitly include. References are never created for unsupported
* formats, because attaching an unparsed file would imply the generation
* could use it (§8: don't imply a document provides capabilities its parser
* doesn't support).
*
* @param {object} doc a Document model from documents.js ingestDocument
* @param {object} [options]
* @param {string} [options.label] what the reference is for (e.g. 'context')
* @returns {object|null} a reference object, or null when not attachable
*/
function buildReference(doc, options = {}) {
	if (!doc) return null;
	if (doc.support !== "full") return null;
	if (!isReferenceable(doc)) return null;
	const text = doc.text ?? "";
	const truncated = text.length > MAX_REFERENCE_CHARS;
	return {
		id: doc.id,
		filename: doc.filename,
		label: options.label ?? doc.label,
		category: doc.category,
		format: doc.format,
		extractedChars: text.length,
		attachedChars: Math.min(text.length, MAX_REFERENCE_CHARS),
		truncated,
		excerpt: previewDocument(doc).slice(0, 120),
		content: truncated ? text.slice(0, MAX_REFERENCE_CHARS) : text,
		hasTables: Boolean(doc.tables && doc.tables.length),
		tableCount: doc.tables?.length ?? 0,
		headingCount: doc.headings?.length ?? 0
	};
}
/**
* Build the document references for a generation request from a list of
* documents and the set of document ids the user referenced.
*
* Documents not in `referencedIds` are not attached, even if referenceable:
* a reference is an explicit act of context selection, matching how the @
* mention system selects context rather than granting permission (§9).
*
* @param {Array} docs all ingested documents
* @param {Set<string>|Array<string>} referencedIds ids the user referenced
* @returns {{references: Array, skipped: Array}}
*/
function buildReferences(docs, referencedIds) {
	const ids = referencedIds instanceof Set ? referencedIds : new Set(referencedIds ?? []);
	const references = [];
	const skipped = [];
	for (const doc of docs ?? []) {
		if (!ids.has(doc.id)) continue;
		const reference = buildReference(doc);
		if (reference) references.push(reference);
		else skipped.push({
			id: doc.id,
			filename: doc.filename,
			reason: doc.support === "unsupported" ? `The ${doc.format} format cannot be parsed, so its content cannot be used as generation context.` : "This document has no extractable text to attach as reference."
		});
	}
	return {
		references,
		skipped
	};
}
/**
* Build the full generation request body for an image or video generation,
* merging the user's prompt with the attached document references.
*
* The prompt is passed through unchanged. Document content is attached in a
* structured `references` field — separate from the prompt — so the
* generation step and the reference conditioning are not conflated. The
* returned object records what was attached, so the UI can report it truthfully.
*
* @param {object} options
* @param {string} options.prompt the user's prompt
* @param {Array} options.docs ingested documents
* @param {Set<string>|Array<string>} options.referencedIds referenced document ids
* @param {object} [options.base] base request fields (model, size, …)
* @returns {object} request body plus a `_referenceReport` for honest UI
*/
function buildGenerationRequest({ prompt, docs, referencedIds, base = {} }) {
	const { references, skipped } = buildReferences(docs, referencedIds);
	const totalAttached = references.reduce((sum, ref) => sum + ref.attachedChars, 0);
	return {
		...base,
		prompt,
		references,
		_referenceReport: {
			count: references.length,
			attachedChars: totalAttached,
			truncated: references.filter((ref) => ref.truncated).map((ref) => ref.filename),
			skipped
		}
	};
}
/**
* Extract the document ids referenced in a prompt from @ mention segments.
*
* A document reference is an @mention whose id resolves to an ingested
* document. This reads the mention segments (the @ mention system's own
* parsed output) and returns the set of resource ids that match documents.
*
* @param {Array} segments mention segments from mentions.js parsePrompt
* @param {Array} docs ingested documents
* @returns {Set<string>} referenced document ids
*/
function referencedDocumentIds(segments, docs) {
	const ids = /* @__PURE__ */ new Set();
	for (const segment of segments ?? []) if (segment?.type === "mention" && segment.category === "resources") {
		const doc = (docs ?? []).find((d) => d.id === segment.id);
		if (doc && isReferenceable(doc)) ids.add(segment.id);
	}
	return ids;
}
var MAX_REFERENCE_CHARS;
var init_document_generation = __esmMin((() => {
	init_documents();
	MAX_REFERENCE_CHARS = 4e3;
}));
//#endregion
//#region src/areas/ImageArea.jsx
init_geometry();
const LayersPanel = lazy(() => Promise.resolve().then(() => (init_LayersPanel(), LayersPanel_exports)).then((m) => ({ default: m.LayersPanel })));
const Viewport3D$1 = lazy(() => Promise.resolve().then(() => (init_Viewport3D(), Viewport3D_exports)));
const DEFAULT_SIZES = [
	"1024x1024",
	"1536x1024",
	"1024x1536",
	"auto"
];
const TERMINAL$1 = /* @__PURE__ */ new Set([
	"succeeded",
	"failed",
	"cancelled",
	"timed_out"
]);
const bytesOf$1 = (value) => {
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0) return "—";
	if (n < 1024) return `${n} B`;
	if (n < 1048576) return `${(n / 1024).toFixed(1)} kB`;
	return `${(n / 1048576).toFixed(2)} MB`;
};
const when$1 = (value) => {
	const time = Number(value);
	return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : "—";
};
function ImageArea({ provider, readiness, refreshReadiness, onSettings, industryMode = false, localOnlyMode = false }) {
	const [jobs, setJobs] = useState([]);
	const [prompt, setPrompt] = useState("");
	const [promptHistory, setPromptHistory] = useState([]);
	const [docs, setDocs] = useState([]);
	const initialScene = [{
		id: "scene-cube",
		name: "Cube",
		transform: {
			position: [
				0,
				1,
				0
			],
			rotation: [
				20,
				30,
				0
			],
			scale: [
				1,
				1,
				1
			]
		},
		geometry: boxGeometry(1),
		visible: true,
		locked: false
	}];
	const [history, setHistory] = useState(() => createHistory({ initial: initialScene }));
	const [previewScene, setPreviewScene] = useState(null);
	const scene = previewScene ?? current(history);
	const [gizmoMode, setGizmoMode] = useState("move");
	const [selectedObjectId, setSelectedObjectId] = useState(null);
	const commitScene = useCallback((next) => {
		const state = next ?? previewScene ?? current(history);
		setHistory((h) => commit(h, state, "Edit 3D scene"));
		setPreviewScene(null);
	}, [previewScene, history]);
	const doUndo = useCallback(() => {
		setHistory((h) => undo(h).history);
		setPreviewScene(null);
	}, []);
	const doRedo = useCallback(() => {
		setHistory((h) => redo(h).history);
		setPreviewScene(null);
	}, []);
	const [size, setSize] = useState("auto");
	const [model, setModel] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(null);
	const [notice, setNotice] = useState("");
	const [analysisByJob, setAnalysisByJob] = useState({});
	const [editPromptByJob, setEditPromptByJob] = useState({});
	const connection = useMemo(() => {
		const mediaImage = readiness?.media?.image;
		const preferred = mediaImage?.connectionId;
		if (preferred === "klyvaron-native" && mediaImage?.models?.length) return {
			id: "klyvaron-native",
			label: "Klyvaron Native (first-party verified weights)",
			firstParty: true,
			configured: true,
			models: mediaImage.models,
			sizes: mediaImage.sizes ?? [
				"256x256",
				"512x512",
				"768x512",
				"512x768"
			]
		};
		const candidates = provider?.connections ?? [];
		return candidates.find((entry) => entry.id === preferred) ?? candidates.find((entry) => entry.modality === "image" && entry.configured) ?? null;
	}, [provider, readiness]);
	const models = connection?.models ?? [];
	const localOnlyUnsupported = Boolean(localOnlyMode && connection && !["klyvaron-native", "comfyui"].includes(connection.id));
	const SIZES = connection?.sizes?.length ? connection.sizes : connection ? [] : DEFAULT_SIZES;
	const fileMentions = useMemo(() => docs.filter((doc) => doc.text != null && doc.text.trim()).map((doc) => ({
		id: doc.id,
		label: doc.filename,
		description: doc.label
	})), [docs]);
	const mentionContext = useMemo(() => buildMentionContext("image", {
		pluginsEnabled: Boolean(readiness?.capabilities?.plugins),
		mcpEnabled: Boolean(readiness?.capabilities?.mcp),
		services: [],
		files: fileMentions
	}), [readiness, fileMentions]);
	useEffect(() => {
		if (models.length && !models.includes(model)) setModel(models[0]);
		if (!models.length && model) setModel("");
	}, [models, model]);
	useEffect(() => {
		if (!SIZES.length) return;
		if (!SIZES.includes(size)) setSize(SIZES.includes("auto") ? "auto" : SIZES[0]);
	}, [SIZES, size]);
	useEffect(() => {
		let alive = true;
		const load = async () => {
			try {
				const data = await api.imageJobs();
				if (alive) setJobs(data.jobs ?? []);
			} catch (e) {
				if (alive) setError(e);
			}
		};
		load();
		return () => {
			alive = false;
		};
	}, []);
	const pending = jobs.some((job) => !TERMINAL$1.has(job.state));
	useEffect(() => {
		if (!pending) return;
		let alive = true;
		const id = setInterval(async () => {
			try {
				const data = await api.imageJobs();
				if (alive) setJobs(data.jobs ?? []);
			} catch {}
		}, 1e3);
		return () => {
			alive = false;
			clearInterval(id);
		};
	}, [pending]);
	const generate = async (event, promptText) => {
		if (event?.preventDefault) event.preventDefault();
		const text = (promptText ?? prompt).trim();
		if (!connection || !model || !text) return;
		if (localOnlyUnsupported) {
			setError(Error("Local-only mode blocked this remote image provider. Choose native Klyvaron or local ComfyUI, or turn Local-only off to use remote APIs that may bill."));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice("");
		setPrompt(text);
		setPromptHistory((current) => [text, ...current.filter((entry) => entry !== text)].slice(0, 20));
		try {
			const segments = parsePrompt(text);
			const { referencedDocumentIds, buildGenerationRequest } = await Promise.resolve().then(() => (init_document_generation(), document_generation_exports));
			const refIds = referencedDocumentIds(segments, docs);
			const body = buildGenerationRequest({
				prompt: text,
				docs,
				referencedIds: refIds,
				base: {
					size: SIZES.length ? size : void 0,
					model,
					localOnly: localOnlyMode,
					...industryMode ? { industryMode: "manufacturing" } : {}
				}
			});
			const report = body._referenceReport;
			const job = await api.generateImage(body);
			if (report.count > 0) setNotice("Generation queued with " + report.count + " document reference(s) attached (" + report.attachedChars + " characters of extracted context)." + (report.truncated.length ? " Some references were truncated: " + report.truncated.join(", ") + "." : ""));
			setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)]);
			setPrompt("");
			setNotice("Generation queued. The image appears here when the provider returns bytes this build can validate.");
		} catch (e) {
			setError(e);
		} finally {
			setBusy(false);
		}
	};
	const remove = async (id) => {
		setError(null);
		try {
			await api.deleteImageJob(id);
			setJobs((current) => current.filter((job) => job.id !== id));
			setNotice("Image and its job record deleted.");
			await refreshReadiness?.();
		} catch (e) {
			setError(e);
		}
	};
	const succeeded = jobs.filter((job) => job.state === "succeeded");
	const failed = jobs.filter((job) => job.state === "failed" || job.state === "cancelled" || job.state === "timed_out");
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(import_jsx_runtime$3.Fragment, { children: [
		/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Panel, {
			title: "Online image generation",
			actions: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
				onClick: onSettings,
				children: "Provider Settings"
			}),
			children: [
				!connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Banner, {
					tone: "warn",
					title: "No image provider is configured",
					children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Add an image-capable connection in Provider Settings (OpenAI Images, Gemini Images, Stability AI, Recraft, Ideogram, FLUX, fal.ai, Replicate, Adobe Firefly or ComfyUI) and test it. A chat connection is not reused as an image provider: a model name in a chat list does not prove image generation." }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "No simulated output or local fallback is ever shown here." })]
				}) : null,
				connection && !models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "warn",
					title: "This image connection has no models yet",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
						"Use ",
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: "Test connection" }),
						" in Provider Settings to read the image-model list. A generation without a listed model is refused rather than guessed."
					] })
				}) : null,
				localOnlyMode && !connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "warn",
					title: "No local image model is available",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Local-only mode blocks remote image providers. Install or configure a verified Klyvaron image model or a self-hosted ComfyUI endpoint; no remote request will be sent." })
				}) : null,
				localOnlyUnsupported ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "warn",
					title: "Remote image provider blocked",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
						"Local-only mode prevents this request from reaching ",
						connection?.label ?? "the selected provider",
						". Choose local Klyvaron/ComfyUI or explicitly turn Local-only off; remote APIs may bill."
					] })
				}) : null,
				!localOnlyMode && connection && !["klyvaron-native", "comfyui"].includes(connection.id) ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "warn",
					title: "Remote image provider may bill",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
						"Local-only is off. Requests go to ",
						connection.label,
						"; check the provider’s current pricing, retention and terms. Ragam does not guarantee a free tier."
					] })
				}) : null,
				industryMode && connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "warn",
					title: "Manufacturing prompt guidance is on",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Guidance is appended to image prompts as advisory text. Generated images are illustrative, not evidence of actual equipment, safe operation or approved procedures." })
				}) : null,
				connection && models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
					className: "stack",
					style: { gap: 12 },
					children: [SIZES.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Field, {
						label: "Size",
						hint: "Requested dimensions; the stored artifact records what was actually returned.",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("select", {
							className: "select",
							value: size,
							onChange: (e) => setSize(e.target.value),
							disabled: busy,
							style: { width: 200 },
							children: SIZES.map((value) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("option", {
								value,
								children: value
							}, value))
						})
					}) : null, /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(PromptComposer, {
						workspace: "image",
						context: mentionContext,
						value: prompt,
						onChange: setPrompt,
						onGenerate: (text) => generate(null, text),
						models,
						model,
						onModelChange: setModel,
						history: promptHistory,
						placeholder: "Describe the image to generate… use @ to reference a model, tool or file",
						generateLabel: "Generate image",
						busy,
						onAttachFiles: () => {
							onSettings?.();
						}
					})]
				}) : null,
				error ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(ErrorNote, { error }) : null,
				notice ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
					tone: "ok",
					title: "Queued",
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: notice })
				}) : null,
				jobs.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Stats, { children: [
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
						label: "Images stored",
						value: succeeded.length,
						note: "Validated containers only"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
						label: "Failed jobs",
						value: failed.length,
						note: "No substitute output"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
						label: "Jobs shown",
						value: jobs.length,
						note: "Newest first"
					})
				] }) : null,
				jobs.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
					className: "image-jobs",
					children: jobs.map((job) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("article", {
						className: "image-job panel",
						"data-state": job.state,
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row between",
								children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: job.state === "succeeded" ? "Generated image" : `Job ${job.state}` }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("small", { children: when$1(job.createdAt) })]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
								className: "small",
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: "Prompt:" }),
									" ",
									job.params?.prompt
								]
							}),
							job.params?.industryMode === "manufacturing" ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", {
								className: "small",
								children: "Manufacturing prompt guidance applied · illustrative output only."
							}) : null,
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
								className: "small",
								children: [
									job.params?.provider,
									" · ",
									job.result?.model ?? job.params?.model,
									job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf$1(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ""
								]
							}),
							job.state === "succeeded" && job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("img", {
								className: "generated-image",
								loading: "lazy",
								src: api.imageArtifactUrl(job.id),
								alt: job.result?.revisedPrompt ?? job.params?.prompt ?? "Generated image"
							}) : null,
							job.state === "failed" || job.state === "cancelled" || job.state === "timed_out" ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
								tone: "bad",
								title: "No image was produced",
								children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: job.error ?? "The job ended without an artifact." })
							}) : null,
							!TERMINAL$1.has(job.state) ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
								className: "small",
								children: [
									"Waiting for the provider… ",
									job.stage ?? job.state,
									". The image is not shown until its bytes pass validation."
								]
							}) : null,
							analysisByJob[job.id] ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
								className: "small",
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("strong", { children: [
										"Vision analysis (",
										analysisByJob[job.id].modelId,
										"):"
									] }),
									" ",
									analysisByJob[job.id].description ?? analysisByJob[job.id].summary,
									analysisByJob[job.id].scene ? ` · scene: ${analysisByJob[job.id].scene} (${(Number(analysisByJob[job.id].confidence ?? 0) * 100).toFixed(1)}%) · layout: ${analysisByJob[job.id].layout}` : ""
								]
							}) : null,
							job.state === "succeeded" && job.artifact && readiness?.capabilities?.imageEditing ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row",
								style: {
									gap: 8,
									marginTop: 6
								},
								children: [
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("input", {
										className: "input",
										value: editPromptByJob[job.id] ?? "",
										placeholder: "Edit prompt (e.g. cobalt ocean waves)…",
										onChange: (e) => setEditPromptByJob((prev) => ({
											...prev,
											[job.id]: e.target.value
										}))
									}),
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
										disabled: busy || !(editPromptByJob[job.id] ?? "").trim(),
										onClick: async () => {
											setBusy(true);
											setError(null);
											try {
												const editedJob = await api.editImage({
													model: model.startsWith("klyvaron-") ? model : void 0,
													sourceJobId: job.id,
													prompt: editPromptByJob[job.id].trim(),
													localOnly: localOnlyMode,
													...industryMode ? { industryMode: "manufacturing" } : {}
												});
												setJobs((current) => [editedJob, ...current]);
											} catch (e) {
												setError(e);
											} finally {
												setBusy(false);
											}
										},
										children: "Edit image"
									}),
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
										disabled: busy,
										onClick: async () => {
											setBusy(true);
											setError(null);
											try {
												const res = await api.understandImage({
													model: model.startsWith("klyvaron-") ? model : void 0,
													sourceJobId: job.id,
													localOnly: localOnlyMode,
													...industryMode ? { industryMode: "manufacturing" } : {}
												});
												setAnalysisByJob((prev) => ({
													...prev,
													[job.id]: res
												}));
											} catch (e) {
												setError(e);
											} finally {
												setBusy(false);
											}
										},
										children: "Understand image"
									})
								]
							}) : null,
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row",
								children: [
									job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("a", {
										className: "button",
										href: api.imageArtifactUrl(job.id),
										download: `image-${job.id.slice(0, 8)}.${job.artifact.format === "jpeg" ? "jpg" : job.artifact.format}`,
										children: "Download"
									}) : null,
									job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(CopyButton, {
										text: JSON.stringify(job, null, 2),
										label: "Copy JSON",
										className: "ghost small"
									}) : null,
									/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
										variant: "danger",
										onClick: () => remove(job.id),
										children: "Delete image and record"
									})
								]
							})
						]
					}, job.id))
				}) : /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(EmptyState, {
					title: "No image jobs yet",
					children: "Generate an image to create the first job. A job that fails stays visible with its reason and never becomes a picture."
				})
			]
		}),
		/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Panel, {
			title: "3D Scene",
			subtitle: "Interactive viewport",
			actions: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(import_jsx_runtime$3.Fragment, { children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
				onClick: doUndo,
				disabled: !canUndo(history),
				title: "Undo last edit",
				children: "↶ Undo"
			}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
				onClick: doRedo,
				disabled: !canRedo(history),
				title: "Redo last edit",
				children: "↷ Redo"
			})] }),
			children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Suspense, {
				fallback: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
					className: "viewport3d-loading",
					children: "Loading 3D viewport…"
				}),
				children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Viewport3D$1, {
					scene,
					onSceneChange: setPreviewScene,
					onCommit: commitScene,
					mode: gizmoMode,
					onModeChange: setGizmoMode
				})
			})
		}),
		/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Panel, {
			title: "Scene Hierarchy",
			subtitle: "Layers and objects",
			children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Suspense, {
				fallback: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
					className: "viewport3d-loading",
					children: "Loading layers…"
				}),
				children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(LayersPanel, {
					scene,
					onSceneChange: (next) => {
						setPreviewScene(next);
						commitScene(next);
					},
					selectedId: selectedObjectId,
					onSelect: setSelectedObjectId
				})
			})
		}),
		/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(DocumentsPanel, {
			docs,
			onDocsChange: setDocs
		})
	] });
}
//#endregion
//#region src/timeline.js
/** A track holds a sequence of clips and, optionally, keyframes. */
function createTrack({ kind, name, locked = false, hidden = false }) {
	return {
		id: nextId(`track-${kind}`),
		kind,
		name,
		locked,
		hidden,
		clips: [],
		keyframes: []
	};
}
/**
* Create a clip on a track.
*
* @param {object} opts
* @param {'scene'|'object'|'animation'|'camera'|'audio'|'caption'} opts.kind
* @param {string} [opts.name]
* @param {number} opts.startFrame first frame the clip occupies
* @param {number} opts.duration number of frames
* @param {object} [opts.payload] clip-specific data (caption text, src, …)
*/
function createClip({ kind, name, startFrame, duration, payload = {} }) {
	return {
		id: nextId(`clip-${kind}`),
		kind,
		name: name ?? kind,
		startFrame: Math.max(0, Math.floor(startFrame)),
		duration: Math.max(1, Math.floor(duration)),
		payload
	};
}
/** The end frame of a clip (exclusive). */
function clipEnd(clip) {
	return clip.startFrame + clip.duration;
}
/** Whether two clips overlap in frame range (on the same track). */
function overlaps(a, b) {
	return clipEnd(a) > b.startFrame && clipEnd(b) > a.startFrame;
}
/**
* Insert a clip into a track, rejecting overlaps with existing clips.
*
* Returns { track, error }. On overlap the track is returned unchanged and
* error describes the conflict, so the UI can show a real reason instead of
* silently stacking clips.
*/
function insertClip(track, clip) {
	for (const existing of track.clips) if (overlaps(existing, clip)) return {
		track,
		error: `A ${clip.kind} clip already occupies frames ${clip.startFrame}–${clipEnd(clip) - 1}; move or trim it first.`
	};
	return {
		track: {
			...track,
			clips: [...track.clips, clip]
		},
		error: null
	};
}
/**
* Build a timeline from tracks.
*
* @param {Array} tracks
* @returns {{tracks, totalFrames, durationMs}}
*/
function buildTimeline(tracks) {
	let totalFrames = 0;
	for (const track of tracks) for (const clip of track.clips) totalFrames = Math.max(totalFrames, clipEnd(clip));
	return {
		tracks,
		totalFrames,
		durationMs: totalFrames * 33.333
	};
}
/**
* Compute the active clip(s) at a given frame across all visible, unlocked
* tracks. This is what playback and frame navigation resolve to.
*
* @param {Array} tracks
* @param {number} frame
* @returns {Array} the clips active at the frame (track, clip pairs)
*/
function clipsAtFrame(tracks, frame) {
	const active = [];
	for (const track of tracks) {
		if (track.hidden) continue;
		for (const clip of track.clips) if (frame >= clip.startFrame && frame < clipEnd(clip)) active.push({
			track,
			clip
		});
	}
	return active;
}
/**
* Advance the playhead by a number of frames, clamping to [0, totalFrames].
*/
function advancePlayhead(playhead, delta, totalFrames) {
	return Math.max(0, Math.min(totalFrames, playhead + Math.floor(delta)));
}
/**
* Cycle a track's lock or visibility. These are independent controls: a
* locked track cannot be edited but can still be visible, and a hidden
* track still holds its clips.
*/
function toggleLock(track) {
	return {
		...track,
		locked: !track.locked
	};
}
function toggleHidden(track) {
	return {
		...track,
		hidden: !track.hidden
	};
}
function sortTracks(tracks) {
	return [...tracks].sort((a, b) => {
		const ai = TRACK_ORDER.indexOf(a.kind);
		const bi = TRACK_ORDER.indexOf(b.kind);
		return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
	});
}
/** The default video timeline: one scene track, ready for the first shot. */
function createDefaultTimeline() {
	return buildTimeline([createTrack({
		kind: "scene",
		name: "Scene"
	})]);
}
var uid, nextId, TRACK_ORDER;
var init_timeline = __esmMin((() => {
	uid = 0;
	nextId = (prefix) => `${prefix}-${++uid}`;
	TRACK_ORDER = [
		"scene",
		"object",
		"animation",
		"camera",
		"audio",
		"caption"
	];
}));
//#endregion
//#region src/components/Timeline.jsx
var Timeline_exports = /* @__PURE__ */ __exportAll({ Timeline: () => Timeline });
function Timeline({ timeline, onTimelineChange, shots, onError }) {
	const [playhead, setPlayhead] = useState(0);
	const [playing, setPlaying] = useState(false);
	const [pxPerFrame, setPxPerFrame] = useState(DEFAULT_PX_PER_FRAME);
	const [selectedClipId, setSelectedClipId] = useState(null);
	const [drag, setDrag] = useState(null);
	const rafRef = useRef(0);
	const lastTickRef = useRef(0);
	const totalFrames = timeline.totalFrames;
	const tracks = sortTracks(timeline.tracks);
	const commit = useCallback((nextTracks) => {
		onTimelineChange?.(buildTimeline(nextTracks));
	}, [onTimelineChange]);
	useEffect(() => {
		if (!playing) return void 0;
		lastTickRef.current = performance.now();
		const tick = (now) => {
			const elapsed = now - lastTickRef.current;
			lastTickRef.current = now;
			const deltaFrames = elapsed / 33.333;
			setPlayhead((prev) => {
				const next = advancePlayhead(prev, deltaFrames, totalFrames);
				if (next >= totalFrames) setPlaying(false);
				return next;
			});
			rafRef.current = requestAnimationFrame(tick);
		};
		rafRef.current = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(rafRef.current);
	}, [playing, totalFrames]);
	const togglePlay = useCallback(() => {
		if (totalFrames === 0) return;
		setPlaying((prev) => !prev);
	}, [totalFrames]);
	const stepFrame = useCallback((delta) => {
		setPlayhead((prev) => advancePlayhead(prev, delta, totalFrames));
	}, [totalFrames]);
	const zoom = useCallback((factor) => {
		setPxPerFrame((prev) => Math.max(MIN_PX_PER_FRAME, Math.min(MAX_PX_PER_FRAME, Math.round(prev * factor))));
	}, []);
	const trackWidth = Math.max(totalFrames * pxPerFrame + 80, 400);
	const frameToX = useCallback((frame) => frame * pxPerFrame + 40, [pxPerFrame]);
	const xToFrame = useCallback((x) => Math.max(0, Math.floor((x - 40) / pxPerFrame)), [pxPerFrame]);
	const onRulerPointerDown = useCallback((event) => {
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const frame = xToFrame(x);
		setPlayhead(Math.min(frame, totalFrames));
		setDrag({
			type: "ruler",
			startX: x,
			lastX: x
		});
	}, [xToFrame, totalFrames]);
	const onRulerPointerMove = useCallback((event) => {
		if (drag?.type !== "ruler") return;
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const frame = xToFrame(x);
		setPlayhead(Math.min(frame, totalFrames));
	}, [
		drag,
		xToFrame,
		totalFrames
	]);
	const addTrack = useCallback((kind) => {
		commit([...timeline.tracks, createTrack({
			kind,
			name: TRACK_LABELS[kind] ?? kind
		})]);
	}, [commit, timeline.tracks]);
	const addShot = useCallback((shot) => {
		const sceneTrack = timeline.tracks.find((t) => t.kind === "scene");
		if (!sceneTrack) {
			onError?.("No scene track to add the shot to.");
			return;
		}
		if (sceneTrack.locked) {
			onError?.("The scene track is locked.");
			return;
		}
		const frame = sceneTrack.clips.length ? Math.max(...sceneTrack.clips.map(clipEnd)) : 0;
		const { track, error } = insertClip(sceneTrack, createClip({
			kind: "scene",
			name: (shot.prompt || "Shot").slice(0, 40),
			startFrame: frame,
			duration: Math.max(1, Math.round((shot.durationMs ?? 3e3) / 33.333)),
			payload: {
				prompt: shot.prompt,
				durationMs: shot.durationMs ?? 3e3
			}
		}));
		if (error) {
			onError?.(error);
			return;
		}
		commit(timeline.tracks.map((t) => t.id === track.id ? track : t));
	}, [
		commit,
		onError,
		timeline.tracks
	]);
	const onClipPointerDown = useCallback((event, track, clip) => {
		event.stopPropagation();
		if (track.locked) return;
		setSelectedClipId(clip.id);
		const rect = event.currentTarget.getBoundingClientRect();
		setDrag({
			type: "clip",
			trackId: track.id,
			clipId: clip.id,
			originStart: clip.startFrame,
			offsetX: event.clientX - rect.left
		});
	}, []);
	useCallback((event) => {
		if (!drag || drag.type !== "clip") return;
		const rect = event.currentTarget.getBoundingClientRect();
		const x = event.clientX - rect.left;
		const deltaFrames = Math.round((x - drag.offsetX) / pxPerFrame);
		const newStart = Math.max(0, drag.originStart + deltaFrames);
		const track = timeline.tracks.find((t) => t.id === drag.trackId);
		const clip = track?.clips.find((c) => c.id === drag.clipId);
		if (!track || !clip) return;
		const { clip: moved, error } = (() => {
			const moved = {
				...clip,
				startFrame: newStart
			};
			return {
				clip: moved,
				error: track.clips.find((c) => c.id !== clip.id && {
					startFrame: moved.startFrame,
					duration: moved.duration
				} && c.startFrame < moved.startFrame + moved.duration && moved.startFrame < clipEnd(c)) ? "would overlap another clip" : null
			};
		})();
		if (error) {
			onError?.(error);
			return;
		}
		commit(timeline.tracks.map((t) => t.id === track.id ? {
			...t,
			clips: t.clips.map((c) => c.id === clip.id ? moved : c)
		} : t));
	}, [
		drag,
		pxPerFrame,
		commit,
		onError,
		timeline.tracks
	]);
	const endDrag = useCallback(() => setDrag(null), []);
	const active = clipsAtFrame(tracks, Math.min(playhead, totalFrames));
	return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
		className: "timeline",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "timeline-controls",
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "btn primary",
						onClick: togglePlay,
						disabled: totalFrames === 0,
						children: playing ? "Pause" : "Play"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "btn",
						onClick: () => stepFrame(-1),
						disabled: playhead <= 0,
						children: "⏮"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "btn",
						onClick: () => stepFrame(1),
						disabled: playhead >= totalFrames,
						children: "⏭"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
						type: "button",
						className: "btn",
						onClick: () => setPlayhead(0),
						disabled: totalFrames === 0,
						children: "Start"
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "timeline-zoom",
						role: "group",
						"aria-label": "Timeline zoom",
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "btn",
								onClick: () => zoom(.7),
								children: "–"
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
								className: "timeline-zoom-value",
								children: [pxPerFrame, " px/frame"]
							}),
							/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
								type: "button",
								className: "btn",
								onClick: () => zoom(1.4),
								children: "+"
							})
						]
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "timeline-add",
						role: "group",
						"aria-label": "Add track",
						children: TRACK_ORDER.map((kind) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("button", {
							type: "button",
							className: "btn small",
							onClick: () => addTrack(kind),
							title: `Add ${TRACK_LABELS[kind]} track`,
							children: ["+ ", TRACK_LABELS[kind]]
						}, kind))
					}),
					/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
						className: "timeline-playhead-readout",
						children: [
							"frame ",
							Math.min(playhead, totalFrames),
							" / ",
							totalFrames
						]
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "timeline-body",
				children: [/* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
					className: "timeline-ruler",
					onPointerDown: onRulerPointerDown,
					onPointerMove: onRulerPointerMove,
					onPointerUp: endDrag,
					onPointerLeave: endDrag,
					children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "timeline-ruler-inner",
						style: { width: trackWidth },
						children: Array.from({ length: Math.ceil((totalFrames + 1) / 10) }, (_, i) => {
							const frame = i * 10;
							return /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "timeline-tick",
								style: { left: frameToX(frame) },
								children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: frame })
							}, frame);
						})
					})
				}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
					className: "timeline-tracks",
					children: [tracks.map((track) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
						className: "timeline-track-row",
						children: [/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "timeline-track-header",
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "button",
									className: "timeline-track-toggle",
									"aria-pressed": track.hidden,
									title: track.hidden ? "Show track" : "Hide track",
									onClick: () => commit(timeline.tracks.map((t) => t.id === track.id ? toggleHidden(t) : t)),
									children: track.hidden ? "○" : "◉"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
									type: "button",
									className: "timeline-track-toggle",
									"aria-pressed": track.locked,
									title: track.locked ? "Unlock track" : "Lock track",
									onClick: () => commit(timeline.tracks.map((t) => t.id === track.id ? toggleLock(t) : t)),
									children: track.locked ? "🔒" : "🔓"
								}),
								/* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
									className: "timeline-track-name",
									children: track.name
								})
							]
						}), /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
							className: "timeline-track-lane",
							style: { width: trackWidth },
							onPointerUp: endDrag,
							children: [track.clips.map((clip) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: `timeline-clip timeline-clip-${clip.kind} ${selectedClipId === clip.id ? "is-selected" : ""}`,
								style: {
									left: frameToX(clip.startFrame),
									width: clip.duration * pxPerFrame
								},
								onPointerDown: (event) => onClipPointerDown(event, track, clip),
								title: `${clip.name} · ${clip.duration} frames`,
								children: clip.name
							}, clip.id)), /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
								className: "timeline-playhead",
								style: { left: frameToX(Math.min(playhead, totalFrames)) }
							})]
						})]
					}, track.id)), totalFrames === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", {
						className: "timeline-empty",
						children: "Add a shot or a track to build the timeline."
					}) : null]
				})]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime.jsxs)("div", {
				className: "timeline-active",
				children: [active.length === 0 ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", {
					className: "timeline-active-empty",
					children: "Nothing at the playhead."
				}) : active.map(({ track, clip }) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", {
					className: "timeline-active-chip",
					children: [
						track.name,
						": ",
						clip.name
					]
				}, clip.id)), shots?.length ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", {
					type: "button",
					className: "btn small",
					onClick: () => addShot(shots[0]),
					children: "Add first shot"
				}) : null]
			})
		]
	});
}
var import_jsx_runtime, TRACK_LABELS, DEFAULT_PX_PER_FRAME, MIN_PX_PER_FRAME, MAX_PX_PER_FRAME;
var init_Timeline = __esmMin((() => {
	init_timeline();
	import_jsx_runtime = require_jsx_runtime();
	TRACK_LABELS = {
		scene: "Scene",
		object: "Object",
		animation: "Animation",
		camera: "Camera",
		audio: "Audio",
		caption: "Caption"
	};
	DEFAULT_PX_PER_FRAME = 8;
	MIN_PX_PER_FRAME = 2;
	MAX_PX_PER_FRAME = 40;
}));
//#endregion
//#region src/areas/VideoArea.jsx
init_timeline();
const Timeline$1 = lazy(() => Promise.resolve().then(() => (init_Timeline(), Timeline_exports)).then((m) => ({ default: m.Timeline })));
const ASPECT_RATIOS = ["16:9", "9:16"];
const RESOLUTIONS = ["720p", "1080p"];
const TERMINAL = /* @__PURE__ */ new Set([
	"succeeded",
	"failed",
	"cancelled",
	"timed_out"
]);
const bytesOf = (value) => {
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0) return "—";
	if (n < 1024) return `${n} B`;
	if (n < 1048576) return `${(n / 1024).toFixed(1)} kB`;
	return `${(n / 1048576).toFixed(2)} MB`;
};
const seconds = (value) => Number.isFinite(value) ? `${value.toFixed(1)} s` : "not measured";
const when = (value) => {
	const time = Number(value);
	return Number.isFinite(time) && time > 0 ? new Date(time).toLocaleString() : "—";
};
function VideoArea({ provider, readiness, refreshReadiness, onSettings, industryMode = false, localOnlyMode = false }) {
	const [jobs, setJobs] = useState([]);
	const [prompt, setPrompt] = useState("");
	const [promptHistory, setPromptHistory] = useState([]);
	const [aspectRatio, setAspectRatio] = useState(ASPECT_RATIOS[0]);
	const [resolution, setResolution] = useState(RESOLUTIONS[0]);
	const [model, setModel] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState(null);
	const [notice, setNotice] = useState("");
	const [shots, setShots] = useState([{
		prompt: "",
		durationMs: 3e3
	}]);
	const [storyboardError, setStoryboardError] = useState(null);
	const [docs, setDocs] = useState([]);
	const [editTimeline, setEditTimeline] = useState(createDefaultTimeline);
	const [videoAnalysisByJob, setVideoAnalysisByJob] = useState({});
	const connection = useMemo(() => {
		const mediaVideo = readiness?.media?.video;
		const preferred = mediaVideo?.connectionId;
		if (preferred === "klyvaron-native" && mediaVideo?.models?.length) return {
			id: "klyvaron-native",
			label: "Klyvaron Native (first-party short-clip H.264 MP4)",
			firstParty: true,
			configured: true,
			models: mediaVideo.models,
			aspectRatios: mediaVideo.aspectRatios ?? [
				"16:9",
				"9:16",
				"1:1"
			],
			resolutions: mediaVideo.resolutions ?? ["480p", "720p"]
		};
		const candidates = provider?.connections ?? [];
		return candidates.find((entry) => entry.id === preferred) ?? candidates.find((entry) => entry.modality === "video" && entry.configured) ?? null;
	}, [provider, readiness]);
	const models = connection?.models ?? [];
	const localOnlyUnsupported = Boolean(localOnlyMode && connection && connection.id !== "klyvaron-native");
	const aspectOptions = connection?.aspectRatios ?? [];
	const resolutionOptions = connection?.resolutions ?? [];
	const fileMentions = useMemo(() => docs.filter((doc) => doc.text != null && doc.text.trim()).map((doc) => ({
		id: doc.id,
		label: doc.filename,
		description: doc.label
	})), [docs]);
	const mentionContext = useMemo(() => buildMentionContext("video", {
		pluginsEnabled: Boolean(readiness?.capabilities?.plugins),
		mcpEnabled: Boolean(readiness?.capabilities?.mcp),
		services: [],
		files: fileMentions
	}), [readiness, fileMentions]);
	useEffect(() => {
		if (models.length && !models.includes(model)) setModel(models[0]);
		if (!models.length && model) setModel("");
	}, [models, model]);
	useEffect(() => {
		if (aspectOptions.length && !aspectOptions.includes(aspectRatio)) setAspectRatio(aspectOptions[0]);
	}, [aspectOptions, aspectRatio]);
	useEffect(() => {
		if (resolutionOptions.length && !resolutionOptions.includes(resolution)) setResolution(resolutionOptions[0]);
	}, [resolutionOptions, resolution]);
	useEffect(() => {
		let alive = true;
		const load = async () => {
			try {
				const data = await api.videoJobs();
				if (alive) setJobs(data.jobs ?? []);
			} catch (e) {
				if (alive) setError(e);
			}
		};
		load();
		return () => {
			alive = false;
		};
	}, []);
	const pending = jobs.some((job) => !TERMINAL.has(job.state));
	useEffect(() => {
		if (!pending) return;
		let alive = true;
		const id = setInterval(async () => {
			try {
				const data = await api.videoJobs();
				if (alive) setJobs(data.jobs ?? []);
			} catch {}
		}, 2e3);
		return () => {
			alive = false;
			clearInterval(id);
		};
	}, [pending]);
	const generate = async (event, promptText) => {
		if (event?.preventDefault) event.preventDefault();
		const text = (promptText ?? prompt).trim();
		if (!connection || !model || !text) return;
		if (localOnlyUnsupported) {
			setError(Error("Local-only mode blocked this remote video provider. Only verified native Klyvaron video runs without a vendor API call; turn Local-only off to use remote APIs that may bill."));
			return;
		}
		setBusy(true);
		setError(null);
		setNotice("");
		setPrompt(text);
		setPromptHistory((current) => [text, ...current.filter((entry) => entry !== text)].slice(0, 20));
		try {
			const segments = parsePrompt(text);
			const { referencedDocumentIds, buildGenerationRequest } = await Promise.resolve().then(() => (init_document_generation(), document_generation_exports));
			const refIds = referencedDocumentIds(segments, docs);
			const body = buildGenerationRequest({
				prompt: text,
				docs,
				referencedIds: refIds,
				base: {
					aspectRatio,
					resolution,
					model,
					localOnly: localOnlyMode,
					...industryMode ? { industryMode: "manufacturing" } : {}
				}
			});
			const report = body._referenceReport;
			const job = await api.generateVideo(body);
			if (report.count > 0) setNotice("Generation queued with " + report.count + " document reference(s) attached (" + report.attachedChars + " characters of extracted context)." + (report.truncated.length ? " Some references were truncated: " + report.truncated.join(", ") + "." : ""));
			setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)]);
			setPrompt("");
			setNotice("Generation queued. A provider renders this for minutes; the clip appears here only when its bytes pass validation.");
		} catch (e) {
			setError(e);
		} finally {
			setBusy(false);
		}
	};
	const cancel = async (id) => {
		setError(null);
		try {
			await api.cancelVideoJob(id);
			const job = await api.videoJob(id);
			setJobs((current) => current.map((entry) => entry.id === id ? job : entry));
			setNotice("Cancellation requested. A running provider request is aborted; no partial clip is shown.");
		} catch (e) {
			setError(e);
		}
	};
	const remove = async (id) => {
		setError(null);
		try {
			await api.deleteVideoJob(id);
			setJobs((current) => current.filter((job) => job.id !== id));
			setNotice("Video and its job record deleted.");
			await refreshReadiness?.();
		} catch (e) {
			setError(e);
		}
	};
	const succeeded = jobs.filter((job) => job.state === "succeeded");
	const failed = jobs.filter((job) => [
		"failed",
		"cancelled",
		"timed_out"
	].includes(job.state));
	const timeline = useMemo(() => {
		const valid = shots.filter((shot) => shot.prompt.trim());
		if (!valid.length) return null;
		let total = 0;
		return valid.map((shot, index) => {
			const offsetMs = total;
			total += Number(shot.durationMs) || 0;
			return {
				index,
				prompt: shot.prompt.trim(),
				durationMs: Number(shot.durationMs) || 0,
				offsetMs,
				endMs: total
			};
		});
	}, [shots]);
	const addShot = () => setShots((current) => [...current, {
		prompt: "",
		durationMs: 3e3
	}]);
	const updateShot = (index, key, value) => setShots((current) => current.map((shot, i) => i === index ? {
		...shot,
		[key]: value
	} : shot));
	const removeShot = (index) => setShots((current) => current.filter((_, i) => i !== index));
	const renderStoryboard = async () => {
		setError(null);
		setNotice("");
		setStoryboardError(null);
		const valid = shots.filter((shot) => shot.prompt.trim());
		if (!valid.length) {
			setStoryboardError(Error("Add at least one shot with a prompt before rendering."));
			return;
		}
		if (!connection || !model) {
			setStoryboardError(Error("A video provider and model are required to render a storyboard."));
			return;
		}
		setBusy(true);
		try {
			const board = await api.renderStoryboard({
				shots: valid.map((shot) => ({
					prompt: shot.prompt.trim(),
					durationMs: Number(shot.durationMs)
				})),
				aspectRatio,
				model,
				localOnly: localOnlyMode,
				...industryMode ? { industryMode: "manufacturing" } : {}
			});
			setJobs((current) => [board, ...current.filter((entry) => entry.id !== board.id)]);
			setNotice("Storyboard render queued. The clip appears here only when its bytes pass validation.");
		} catch (e) {
			setStoryboardError(e);
		} finally {
			setBusy(false);
		}
	};
	return /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
		className: "stack",
		children: [
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Panel, {
				title: "Storyboard",
				actions: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
					onClick: addShot,
					children: "Add shot"
				}),
				children: [
					/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Compose a clip as an ordered list of shots. The Core validates the plan and builds the timeline when you render; nothing is sent until you do. A storyboard that fails validation is refused, never partially rendered." }),
					shots.map((shot, index) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
						className: "row",
						style: {
							gap: 8,
							marginBottom: 8,
							alignItems: "flex-start"
						},
						children: [
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Field, {
								label: `Shot ${index + 1}`,
								children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("input", {
									className: "input",
									value: shot.prompt,
									placeholder: "Describe this shot…",
									onChange: (e) => updateShot(index, "prompt", e.target.value)
								})
							}),
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Field, {
								label: "Duration (ms)",
								hint: "500–60000",
								children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("input", {
									className: "input",
									type: "number",
									min: 500,
									max: 6e4,
									value: shot.durationMs,
									onChange: (e) => updateShot(index, "durationMs", Number(e.target.value))
								})
							}),
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
								variant: "danger",
								onClick: () => removeShot(index),
								disabled: shots.length === 1,
								children: "Remove"
							})
						]
					}, index)),
					timeline ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
						style: { marginTop: 8 },
						children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Stats, { children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
							label: "Shots",
							value: timeline.length,
							note: "in the timeline"
						}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
							label: "Total",
							value: `${(timeline[timeline.length - 1].endMs / 1e3).toFixed(1)} s`,
							note: "composed duration"
						})] }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
							style: { marginTop: 8 },
							children: timeline.map((shot) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
								className: "row between small",
								style: {
									borderBottom: "1px solid var(--line)",
									paddingBottom: 4
								},
								children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", { children: shot.prompt }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
									className: "muted",
									children: [
										(shot.offsetMs / 1e3).toFixed(1),
										"s – ",
										(shot.endMs / 1e3).toFixed(1),
										"s · ",
										shot.durationMs,
										"ms"
									]
								})]
							}, shot.index))
						})]
					}) : /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(EmptyState, {
						title: "No shots yet",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("span", {
							className: "small",
							children: "Add a shot to build a timeline."
						})
					}),
					storyboardError ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(ErrorNote, { error: storyboardError }) : null,
					connection && models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
						variant: "primary",
						busy,
						onClick: renderStoryboard,
						disabled: busy || !timeline,
						children: "Render storyboard"
					}) : null
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Panel, {
				title: "Timeline",
				subtitle: "Drag the ruler to scrub · drag clips to move them",
				children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Suspense, {
					fallback: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
						className: "viewport3d-loading",
						children: "Loading timeline…"
					}),
					children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Timeline$1, {
						timeline: editTimeline,
						onTimelineChange: setEditTimeline,
						shots,
						onError: (message) => setStoryboardError(Error(message))
					})
				})
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Panel, {
				title: "Online video generation",
				actions: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
					onClick: onSettings,
					children: "Provider Settings"
				}),
				children: [
					!connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Banner, {
						tone: "warn",
						title: "No video provider is configured",
						children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Add a video-capable connection in Provider Settings (Google Veo, Runway, Luma, fal.ai video or Replicate video) and test it. A chat or image connection is not reused for video: a model name in another list does not prove video generation." }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "No simulated output or local fallback is ever shown here." })]
					}) : null,
					connection && !models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "warn",
						title: "This video connection has no models yet",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
							"Use ",
							/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: "Test connection" }),
							" in Provider Settings to read the video-model list. A generation without a listed model is refused rather than guessed."
						] })
					}) : null,
					localOnlyMode && !connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "warn",
						title: "No local video model is available",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Local-only mode blocks remote video providers. Install a verified Klyvaron video model; no remote request will be sent." })
					}) : null,
					localOnlyUnsupported ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "warn",
						title: "Remote video provider blocked",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
							"Local-only mode prevents this request from reaching ",
							connection?.label ?? "the selected provider",
							". Choose verified native Klyvaron or explicitly turn Local-only off; remote APIs may bill."
						] })
					}) : null,
					!localOnlyMode && connection && connection.id !== "klyvaron-native" ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "warn",
						title: "Remote video provider may bill",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", { children: [
							"Local-only is off. Requests go to ",
							connection.label,
							"; check the provider’s current pricing, retention and terms. Ragam does not guarantee a free tier."
						] })
					}) : null,
					industryMode && connection ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "warn",
						title: "Manufacturing prompt guidance is on",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: "Guidance is appended to video prompts as advisory text. Generated clips are illustrative, not evidence of actual equipment, safe operation or approved procedures." })
					}) : null,
					connection && models.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
						className: "stack",
						style: { gap: 12 },
						children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
							className: "row",
							style: { flexWrap: "wrap" },
							children: [aspectOptions.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Field, {
								label: "Aspect ratio",
								hint: "What the provider is asked for; the artifact records what arrived.",
								children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("select", {
									className: "select",
									value: aspectRatio,
									onChange: (e) => setAspectRatio(e.target.value),
									disabled: busy,
									style: { width: 150 },
									children: aspectOptions.map((value) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("option", {
										value,
										children: value
									}, value))
								})
							}) : null, resolutionOptions.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Field, {
								label: "Resolution",
								hint: "The resolutions this adapter documents for the selected provider.",
								children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("select", {
									className: "select",
									value: resolution,
									onChange: (e) => setResolution(e.target.value),
									disabled: busy,
									style: { width: 150 },
									children: resolutionOptions.map((value) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("option", {
										value,
										children: value
									}, value))
								})
							}) : null]
						}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(PromptComposer, {
							workspace: "video",
							context: mentionContext,
							value: prompt,
							onChange: setPrompt,
							onGenerate: (text) => generate(null, text),
							models,
							model,
							onModelChange: setModel,
							history: promptHistory,
							placeholder: "Describe the shot, motion and camera… use @ to reference a model, timeline or file",
							generateLabel: "Generate video",
							busy,
							onAttachFiles: () => {
								onSettings?.();
							}
						})]
					}) : null,
					error ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(ErrorNote, { error }) : null,
					notice ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
						tone: "ok",
						title: "Queued",
						children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: notice })
					}) : null,
					jobs.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)(Stats, { children: [
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
							label: "Videos stored",
							value: succeeded.length,
							note: "Validated containers only"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
							label: "Failed or cancelled",
							value: failed.length,
							note: "No substitute output"
						}),
						/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Stat, {
							label: "Jobs shown",
							value: jobs.length,
							note: "Newest first"
						})
					] }) : null,
					jobs.length ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
						className: "video-jobs",
						children: jobs.map((job) => /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("article", {
							className: "video-job panel",
							"data-state": job.state,
							children: [
								/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
									className: "row between",
									children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: job.state === "succeeded" ? "Generated video" : `Job ${job.state}` }), /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("small", { children: when(job.createdAt) })]
								}),
								/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
									className: "small",
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("strong", { children: "Prompt:" }),
										" ",
										job.params?.prompt
									]
								}),
								job.params?.industryMode === "manufacturing" ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", {
									className: "small",
									children: "Manufacturing prompt guidance applied · illustrative clip only."
								}) : null,
								/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
									className: "small",
									children: [
										job.params?.provider,
										" · ",
										job.result?.model ?? job.params?.model,
										job.result?.durationSeconds != null ? ` · ${seconds(job.result.durationSeconds)}` : "",
										job.result?.aspectRatio ? ` · ${job.result.aspectRatio}` : "",
										job.result?.resolution ? ` · ${job.result.resolution}` : "",
										job.artifact ? ` · ${job.artifact.format?.toUpperCase()} · ${bytesOf(job.artifact.byteLength)} · sha256 ${job.artifact.sha256?.slice(0, 12)}…` : ""
									]
								}),
								job.state === "succeeded" && job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("div", {
									className: "video-player-wrapper",
									children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("video", {
										controls: true,
										playsInline: true,
										preload: "metadata",
										src: api.videoArtifactUrl(job.id),
										children: [
											"Your browser cannot play this video. ",
											/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("a", {
												href: api.videoArtifactUrl(job.id),
												children: "Download it"
											}),
											"."
										]
									})
								}) : null,
								job.state === "failed" || job.state === "cancelled" || job.state === "timed_out" ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Banner, {
									tone: job.state === "cancelled" ? "warn" : "bad",
									title: "No video was produced",
									children: /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", { children: job.error ?? "The job ended without an artifact." })
								}) : null,
								!TERMINAL.has(job.state) ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
									className: "job-progress",
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
											className: "job-progress-header",
											children: [/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
												className: "small",
												children: ["Provider rendering… ", job.stage ?? job.state]
											}), /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("span", {
												className: "small",
												children: [job.progress ?? 0, "%"]
											})]
										}),
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Progress, { value: (job.progress ?? 0) / 100 }),
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("p", {
											className: "small muted",
											children: "The clip is not shown until its bytes pass validation."
										})
									]
								}) : null,
								videoAnalysisByJob[job.id] ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("p", {
									className: "small",
									children: [
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("strong", { children: [
											"Video temporal analysis (",
											videoAnalysisByJob[job.id].modelId,
											"):"
										] }),
										" ",
										videoAnalysisByJob[job.id].description ?? videoAnalysisByJob[job.id].summary,
										videoAnalysisByJob[job.id].motion ? ` · motion: ${videoAnalysisByJob[job.id].motion} (${(Number(videoAnalysisByJob[job.id].motionConfidence ?? 0) * 100).toFixed(1)}%) · env: ${videoAnalysisByJob[job.id].environment}` : ""
									]
								}) : null,
								/* @__PURE__ */ (0, import_jsx_runtime$3.jsxs)("div", {
									className: "row",
									children: [
										job.state === "succeeded" && job.artifact && readiness?.capabilities?.videoUnderstanding ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
											disabled: busy,
											onClick: async () => {
												setBusy(true);
												setError(null);
												try {
													const res = await api.understandVideo({
														model: model.startsWith("klyvaron-") ? model : void 0,
														sourceJobId: job.id,
														localOnly: localOnlyMode,
														...industryMode ? { industryMode: "manufacturing" } : {}
													});
													setVideoAnalysisByJob((prev) => ({
														...prev,
														[job.id]: res
													}));
												} catch (e) {
													setError(e);
												} finally {
													setBusy(false);
												}
											},
											children: "Understand video"
										}) : null,
										job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)("a", {
											className: "button",
											href: api.videoArtifactUrl(job.id),
											download: `video-${job.id.slice(0, 8)}.${job.artifact.format === "mp4" ? "mp4" : job.artifact.format}`,
											children: "Download"
										}) : null,
										job.artifact ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(CopyButton, {
											text: JSON.stringify(job, null, 2),
											label: "Copy JSON",
											className: "ghost small"
										}) : null,
										!TERMINAL.has(job.state) ? /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
											onClick: () => cancel(job.id),
											children: "Cancel"
										}) : null,
										/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(Button, {
											variant: "danger",
											onClick: () => remove(job.id),
											children: "Delete video and record"
										})
									]
								})
							]
						}, job.id))
					}) : /* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(EmptyState, {
						title: "No video jobs yet",
						children: "Generate a clip to create the first job. A job that fails stays visible with its reason and never becomes a video element."
					})
				]
			}),
			/* @__PURE__ */ (0, import_jsx_runtime$3.jsx)(DocumentsPanel, {
				docs,
				onDocsChange: setDocs
			})
		]
	});
}
//#endregion
//#region test/.a11y-build/entry.jsx
init_Viewport3D();
init_Timeline();
//#endregion
export { DocumentsPanel, ImageArea, PromptComposer, Timeline, VideoArea, Viewport3D };
