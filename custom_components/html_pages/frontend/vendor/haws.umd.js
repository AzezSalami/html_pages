(function (global, factory) {
    typeof exports === 'object' && typeof module !== 'undefined' ? factory(exports) :
    typeof define === 'function' && define.amd ? define(['exports'], factory) :
    (global = typeof globalThis !== 'undefined' ? globalThis : global || self, factory(global.HAWS = {}));
})(this, (function (exports) { 'use strict';

    const ERR_CANNOT_CONNECT = 1;
    const ERR_INVALID_AUTH = 2;
    const ERR_CONNECTION_LOST = 3;
    const ERR_HASS_HOST_REQUIRED = 4;
    const ERR_INVALID_HTTPS_TO_HTTP = 5;
    const ERR_INVALID_AUTH_CALLBACK = 6;
    /**
     * Whether a rejection means the connection was lost, either as the bare
     * ERR_CONNECTION_LOST code or as an error result with that code.
     */
    const isConnectionLost = (err) => { var _a; return err === ERR_CONNECTION_LOST ||
        ((_a = err === null || err === void 0 ? void 0 : err.error) === null || _a === void 0 ? void 0 : _a.code) ===
            ERR_CONNECTION_LOST; };

    function auth(accessToken) {
        return {
            type: "auth",
            access_token: accessToken,
        };
    }
    function supportedFeatures() {
        return {
            type: "supported_features",
            id: 1, // Always the first message after auth
            features: { coalesce_messages: 1 },
        };
    }
    function states() {
        return {
            type: "get_states",
        };
    }
    function config() {
        return {
            type: "get_config",
        };
    }
    function services() {
        return {
            type: "get_services",
        };
    }
    function user() {
        return {
            type: "auth/current_user",
        };
    }
    function callService$1(domain, service, serviceData, target, returnResponse) {
        const message = {
            type: "call_service",
            domain,
            service,
            target,
            return_response: returnResponse,
        };
        if (serviceData) {
            message.service_data = serviceData;
        }
        return message;
    }
    function subscribeEvents(eventType) {
        const message = {
            type: "subscribe_events",
        };
        if (eventType) {
            message.event_type = eventType;
        }
        return message;
    }
    function unsubscribeEvents(subscription) {
        return {
            type: "unsubscribe_events",
            subscription,
        };
    }
    function ping() {
        return {
            type: "ping",
        };
    }
    function error(code, message) {
        return {
            type: "result",
            success: false,
            error: {
                code,
                message,
            },
        };
    }

    function parseQuery(queryString) {
        const query = {};
        const items = queryString.split("&");
        for (let i = 0; i < items.length; i++) {
            const item = items[i].split("=");
            const key = decodeURIComponent(item[0]);
            const value = item.length > 1 ? decodeURIComponent(item[1]) : undefined;
            query[key] = value;
        }
        return query;
    }
    const atLeastHaVersion = (version, major, minor, patch) => {
        const [haMajor, haMinor, haPatch] = version.split(".", 3);
        return (Number(haMajor) > major ||
            (Number(haMajor) === major &&
                (patch === undefined
                    ? Number(haMinor) >= minor
                    : Number(haMinor) > minor)) ||
            (patch !== undefined &&
                Number(haMajor) === major &&
                Number(haMinor) === minor &&
                Number(haPatch) >= patch));
    };

    /**
     * Create a web socket connection with a Home Assistant instance.
     */
    // A stalled connection can emit neither open nor close, which leaves the
    // retry below unreachable. Bound how long we wait for the open event.
    const DEFAULT_CONNECT_TIMEOUT = 10000;
    const MSG_TYPE_AUTH_REQUIRED = "auth_required";
    const MSG_TYPE_AUTH_INVALID = "auth_invalid";
    const MSG_TYPE_AUTH_OK = "auth_ok";
    function createSocket(options) {
        var _a;
        if (!options.auth) {
            throw ERR_HASS_HOST_REQUIRED;
        }
        const auth$1 = options.auth;
        // Start refreshing expired tokens even before the WS connection is open.
        // We know that we will need auth anyway.
        let authRefreshTask;
        if (auth$1.expired) {
            authRefreshTask = auth$1.refreshAccessToken();
            // handleOpen awaits the task itself so a failure reaches its error
            // handling. Observe it here too, the socket may never open.
            const clearAuthRefreshTask = () => {
                authRefreshTask = undefined;
            };
            authRefreshTask.then(clearAuthRefreshTask, clearAuthRefreshTask);
        }
        // Convert from http:// -> ws://, https:// -> wss://
        const url = auth$1.wsUrl;
        const connectTimeout = (_a = options.connectTimeout) !== null && _a !== void 0 ? _a : DEFAULT_CONNECT_TIMEOUT;
        function connect(triesLeft, promResolve, promReject) {
            const socket = new WebSocket(url);
            // If invalid auth, we will not try to reconnect.
            let invalidAuth = false;
            // Closing a socket that is still connecting fires close, so whatever
            // retry policy applies below takes it from here.
            const connectTimer = connectTimeout > 0
                ? setTimeout(() => {
                    socket.close();
                }, connectTimeout)
                : undefined;
            const clearConnectTimer = () => {
                if (connectTimer !== undefined) {
                    clearTimeout(connectTimer);
                }
            };
            const closeMessage = () => {
                clearConnectTimer();
                // If we are in error handler make sure close handler doesn't also fire.
                socket.removeEventListener("close", closeMessage);
                if (invalidAuth) {
                    promReject(ERR_INVALID_AUTH);
                    return;
                }
                // Reject if we no longer have to retry
                if (triesLeft === 0) {
                    // We never were connected and will not retry
                    promReject(ERR_CANNOT_CONNECT);
                    return;
                }
                const newTries = triesLeft === -1 ? -1 : triesLeft - 1;
                // Try again in a second
                setTimeout(() => connect(newTries, promResolve, promReject), 1000);
            };
            // Auth is mandatory, so we can send the auth message right away.
            const handleOpen = async (event) => {
                clearConnectTimer();
                try {
                    if (auth$1.expired) {
                        await (authRefreshTask ? authRefreshTask : auth$1.refreshAccessToken());
                    }
                    socket.send(JSON.stringify(auth(auth$1.accessToken)));
                }
                catch (err) {
                    // Refresh token failed
                    invalidAuth = err === ERR_INVALID_AUTH;
                    socket.close();
                }
            };
            const handleMessage = async (event) => {
                let message;
                try {
                    message = JSON.parse(event.data);
                }
                catch (err) {
                    console.error("[Auth phase] Received invalid JSON", err);
                    socket.close();
                    return;
                }
                switch (message.type) {
                    case MSG_TYPE_AUTH_INVALID:
                        invalidAuth = true;
                        socket.close();
                        break;
                    case MSG_TYPE_AUTH_OK:
                        socket.removeEventListener("open", handleOpen);
                        socket.removeEventListener("message", handleMessage);
                        socket.removeEventListener("close", closeMessage);
                        socket.removeEventListener("error", closeMessage);
                        socket.haVersion = message.ha_version;
                        if (atLeastHaVersion(socket.haVersion, 2022, 9)) {
                            socket.send(JSON.stringify(supportedFeatures()));
                        }
                        promResolve(socket);
                        break;
                }
            };
            socket.addEventListener("open", handleOpen);
            socket.addEventListener("message", handleMessage);
            socket.addEventListener("close", closeMessage);
            socket.addEventListener("error", closeMessage);
        }
        return new Promise((resolve, reject) => connect(options.setupRetry, resolve, reject));
    }

    /**
     * Connection that wraps a socket and provides an interface to interact with
     * the Home Assistant websocket API.
     */
    // Each invalid JSON frame delays the next reconnect by this much more, up to
    // the reset time. A connection this long without invalid JSON resets the delay.
    const INVALID_JSON_DELAY_STEP_MS = 5000;
    const INVALID_JSON_RESET_MS = 60000;
    const connectionLost = () => error(ERR_CONNECTION_LOST, "Connection lost");
    class Connection {
        constructor(socket, options) {
            // Subscriptions requested while there is no socket wait here for the reconnect.
            this._socketWaiters = [];
            // Set when reconnecting stopped on invalid auth, nothing will connect anymore.
            this._reconnectFailed = false;
            // Invalid JSON may come back on every connection, so each one delays the
            // next reconnect more. The reset window starts at the last invalid frame or
            // the reconnect after it, so a long reconnect delay doesn't count towards it.
            this._invalidJsonCount = 0;
            this._invalidJsonQuietSince = 0;
            this._handleMessage = (event) => {
                if (this._invalidJsonCount > 0 &&
                    Date.now() - this._invalidJsonQuietSince > INVALID_JSON_RESET_MS) {
                    this._invalidJsonCount = 0;
                }
                let messageGroup;
                try {
                    messageGroup = JSON.parse(event.data);
                }
                catch (err) {
                    // A reply may be lost, so reconnect to settle the commands waiting on it.
                    this._invalidJsonCount++;
                    this._invalidJsonQuietSince = Date.now();
                    console.error("Received invalid JSON, reconnecting", err);
                    this.reconnect(true);
                    return;
                }
                if (!Array.isArray(messageGroup)) {
                    messageGroup = [messageGroup];
                }
                messageGroup.forEach((message) => {
                    const info = this.commands.get(message.id);
                    switch (message.type) {
                        case "event":
                            if (info) {
                                info.callback(message.event);
                            }
                            else {
                                console.warn(`Received event for unknown subscription ${message.id}. Unsubscribing.`);
                                this.sendMessagePromise(unsubscribeEvents(message.id)).catch((err) => {
                                });
                            }
                            break;
                        case "result":
                            // No info is fine. If just sendMessage is used, we did not store promise for result
                            if (info) {
                                if (message.success) {
                                    info.resolve(message.result);
                                    // Don't remove subscriptions.
                                    if (!("subscribe" in info)) {
                                        this.commands.delete(message.id);
                                    }
                                }
                                else {
                                    info.reject(message.error);
                                    this.commands.delete(message.id);
                                }
                            }
                            break;
                        case "pong":
                            if (info) {
                                info.resolve();
                                this.commands.delete(message.id);
                            }
                            else {
                                console.warn(`Received unknown pong response ${message.id}`);
                            }
                            break;
                    }
                });
            };
            this._handleClose = async () => {
                const oldCommands = this.commands;
                // reset to original state except haVersion
                this.commandId = 1;
                this.oldSubscriptions = this.commands;
                this.commands = new Map();
                this.socket = undefined;
                // Reject in-flight sendMessagePromise requests
                oldCommands.forEach((info) => {
                    // We don't cancel subscribeEvents commands in flight
                    // as we will be able to recover them. Rejecting an already
                    // established subscription is a no-op.
                    if (!("subscribe" in info) || !info.subscribe) {
                        info.reject(connectionLost());
                    }
                });
                if (this.closeRequested) {
                    this._rejectWaiting();
                    return;
                }
                this.fireEvent("disconnected");
                // Disable setupRetry, we control it here with auto-backoff
                const options = Object.assign(Object.assign({}, this.options), { setupRetry: 0 });
                const reconnect = (tries, delay) => {
                    setTimeout(async () => {
                        if (this.closeRequested) {
                            this._rejectWaiting();
                            return;
                        }
                        let socket;
                        try {
                            socket = await options.createSocket(options);
                        }
                        catch (err) {
                            if (this.closeRequested) {
                                this._rejectWaiting();
                                return;
                            }
                            this._rejectQueuedMessages();
                            if (err === ERR_INVALID_AUTH) {
                                this._reconnectFailed = true;
                                this._rejectWaiting();
                                this.fireEvent("reconnect-error", err);
                            }
                            else {
                                reconnect(tries + 1);
                            }
                            return;
                        }
                        if (this.closeRequested) {
                            socket.close();
                            this._rejectWaiting();
                            return;
                        }
                        this._invalidJsonQuietSince = Date.now();
                        this._setSocket(socket);
                    }, delay !== null && delay !== void 0 ? delay : Math.min(tries, 5) * 1000);
                };
                if (this.suspendReconnectPromise) {
                    // A rejected suspend promise must not leave the connection down for
                    // good. Surface the rejection the same way as a listener error.
                    await this.suspendReconnectPromise.catch((err) => {
                        Promise.reject(err);
                    });
                    this.suspendReconnectPromise = undefined;
                    // For the first retry after suspend, we will queue up
                    // all messages.
                    this._queuedMessages = [];
                }
                reconnect(0, Math.min(Math.max(this._invalidJsonCount - 1, 0) * INVALID_JSON_DELAY_STEP_MS, INVALID_JSON_RESET_MS));
            };
            // connection options
            //  - setupRetry: amount of ms to retry when unable to connect on initial setup
            //  - createSocket: create a new Socket connection
            this.options = options;
            // id if next command to send
            this.commandId = 2; // socket may send 1 at the start to enable features
            // info about active subscriptions and commands in flight
            this.commands = new Map();
            // map of event listeners
            this.eventListeners = new Map();
            // true if a close is requested by the user
            this.closeRequested = false;
            this._setSocket(socket);
        }
        get connected() {
            // Using conn.socket.OPEN instead of WebSocket for better node support
            return (this.socket !== undefined && this.socket.readyState == this.socket.OPEN);
        }
        _setSocket(socket) {
            this.socket = socket;
            this.haVersion = socket.haVersion;
            socket.addEventListener("message", this._handleMessage);
            socket.addEventListener("close", this._handleClose);
            // Flush the queue first, sendMessage can't send with a command id while
            // messages are queued, which resubscribing does.
            const queuedMessages = this._queuedMessages;
            if (queuedMessages) {
                this._queuedMessages = undefined;
                for (const queuedMsg of queuedMessages) {
                    queuedMsg.resolve();
                }
            }
            const oldSubscriptions = this.oldSubscriptions;
            if (oldSubscriptions) {
                this.oldSubscriptions = undefined;
                oldSubscriptions.forEach((info) => {
                    if ("subscribe" in info && info.subscribe) {
                        const resubscribed = info.subscribe();
                        // If resubscribing failed there is nothing to unsubscribe.
                        info.unsubscribe = () => resubscribed.then((unsub) => unsub(), () => undefined);
                        // We need to settle this in case it wasn't settled yet,
                        // which happens when it was sent while the socket was closing.
                        resubscribed.then(() => info.resolve(), (err) => info.reject(err));
                    }
                });
            }
            const socketWaiters = this._socketWaiters;
            this._socketWaiters = [];
            for (const waiter of socketWaiters) {
                waiter.resolve();
            }
            this.fireEvent("ready");
        }
        addEventListener(eventType, callback) {
            let listeners = this.eventListeners.get(eventType);
            if (!listeners) {
                listeners = [];
                this.eventListeners.set(eventType, listeners);
            }
            listeners.push(callback);
        }
        removeEventListener(eventType, callback) {
            const listeners = this.eventListeners.get(eventType);
            if (!listeners) {
                return;
            }
            const index = listeners.indexOf(callback);
            if (index !== -1) {
                listeners.splice(index, 1);
            }
        }
        fireEvent(eventType, eventData) {
            const listeners = this.eventListeners.get(eventType);
            if (!listeners) {
                return;
            }
            // Iterate a copy, a listener removing itself would skip the next one.
            for (const callback of listeners.slice()) {
                // A listener removed by an earlier one is not called, like EventTarget.
                if (listeners.indexOf(callback) === -1) {
                    continue;
                }
                try {
                    callback(this, eventData);
                }
                catch (err) {
                    // Surface the error without skipping the other listeners or the
                    // work the caller does after the dispatch.
                    Promise.reject(err);
                }
            }
        }
        suspendReconnectUntil(suspendPromise) {
            this.suspendReconnectPromise = suspendPromise;
        }
        suspend() {
            if (!this.suspendReconnectPromise) {
                throw new Error("Suspend promise not set");
            }
            if (this.socket) {
                this.socket.close();
            }
        }
        /**
         * Reconnect the websocket connection.
         * @param force discard old socket instead of gracefully closing it.
         */
        reconnect(force = false) {
            if (!this.socket) {
                return;
            }
            if (!force) {
                this.socket.close();
                return;
            }
            this.socket.removeEventListener("message", this._handleMessage);
            this.socket.removeEventListener("close", this._handleClose);
            this.socket.close();
            this._handleClose();
        }
        close() {
            this.closeRequested = true;
            if (this.socket) {
                this.socket.close();
            }
            this._rejectWaiting();
        }
        /**
         * Subscribe to a specific or all events.
         *
         * @param callback Callback  to be called when a new event fires
         * @param eventType
         * @returns promise that resolves to an unsubscribe function
         */
        async subscribeEvents(callback, eventType) {
            return this.subscribeMessage(callback, subscribeEvents(eventType));
        }
        ping() {
            return this.sendMessagePromise(ping());
        }
        sendMessage(message, commandId) {
            if (!this.connected) {
                throw ERR_CONNECTION_LOST;
            }
            if (this._queuedMessages) {
                if (commandId) {
                    throw new Error("Cannot queue with commandId");
                }
                this._queuedMessages.push({ resolve: () => this.sendMessage(message) });
                return;
            }
            if (!commandId) {
                commandId = this._genCmdId();
            }
            message.id = commandId;
            this.socket.send(JSON.stringify(message));
        }
        sendMessagePromise(message) {
            return new Promise((resolve, reject) => {
                if (this._queuedMessages) {
                    this._queuedMessages.push({
                        reject,
                        resolve: async () => {
                            try {
                                resolve(await this.sendMessagePromise(message));
                            }
                            catch (err) {
                                reject(err);
                            }
                        },
                    });
                    return;
                }
                const commandId = this._genCmdId();
                this.commands.set(commandId, { resolve, reject });
                try {
                    this.sendMessage(message, commandId);
                }
                catch (err) {
                    this.commands.delete(commandId);
                    reject(err === ERR_CONNECTION_LOST ? connectionLost() : err);
                }
            });
        }
        /**
         * Call a websocket command that starts a subscription on the backend.
         *
         * @param message the message to start the subscription
         * @param callback the callback to be called when a new item arrives
         * @param [options.resubscribe] re-established a subscription after a reconnect. Defaults to true.
         * @returns promise that resolves to an unsubscribe function
         */
        async subscribeMessage(callback, subscribeMessage, options) {
            if (!this._isUsable) {
                await this._waitForSocket();
            }
            if (options === null || options === void 0 ? void 0 : options.preCheck) {
                const precheck = await options.preCheck();
                if (!precheck) {
                    throw new Error("Pre-check failed");
                }
                // The socket can have closed while running the pre-check.
                if (!this._isUsable) {
                    await this._waitForSocket();
                }
            }
            let info;
            await new Promise((resolve, reject) => {
                // Command ID that will be used
                const commandId = this._genCmdId();
                // We store unsubscribe on info object. That way we can overwrite it in case
                // we get disconnected and we have to subscribe again.
                info = {
                    resolve,
                    reject,
                    callback,
                    subscribe: (options === null || options === void 0 ? void 0 : options.resubscribe) !== false
                        ? () => this.subscribeMessage(callback, subscribeMessage, options)
                        : undefined,
                    unsubscribe: async () => {
                        var _a;
                        try {
                            if (this.connected && this.commands.get(commandId) === info) {
                                await this.sendMessagePromise(unsubscribeEvents(commandId));
                            }
                        }
                        catch (err) {
                            // The backend drops all subscriptions of a connection when it closes.
                            if (!isConnectionLost(err)) {
                                throw err;
                            }
                        }
                        finally {
                            if (this.commands.get(commandId) === info) {
                                this.commands.delete(commandId);
                            }
                            if (((_a = this.oldSubscriptions) === null || _a === void 0 ? void 0 : _a.get(commandId)) === info) {
                                this.oldSubscriptions.delete(commandId);
                            }
                        }
                    },
                };
                this.commands.set(commandId, info);
                try {
                    this.sendMessage(subscribeMessage, commandId);
                }
                catch (err) {
                    // Happens when the websocket is already closing.
                    // Don't have to handle the error, reconnect logic will pick it up.
                }
            });
            return () => info.unsubscribe();
        }
        get _isUsable() {
            return this.socket !== undefined && !this.closeRequested;
        }
        // Messages are only queued while there is no socket, so waiting for the
        // socket also covers the queue.
        async _waitForSocket() {
            while (!this._isUsable) {
                if (this.closeRequested || this._reconnectFailed) {
                    throw connectionLost();
                }
                await new Promise((resolve, reject) => {
                    this._socketWaiters.push({ resolve, reject });
                });
            }
        }
        _rejectQueuedMessages() {
            const queuedMessages = this._queuedMessages;
            if (!queuedMessages) {
                return;
            }
            this._queuedMessages = undefined;
            for (const msg of queuedMessages) {
                if (msg.reject) {
                    msg.reject(connectionLost());
                }
            }
        }
        // Nothing will connect anymore, don't leave callers hanging.
        _rejectWaiting() {
            var _a;
            this._rejectQueuedMessages();
            const socketWaiters = this._socketWaiters;
            this._socketWaiters = [];
            for (const waiter of socketWaiters) {
                waiter.reject(connectionLost());
            }
            // Settle subscriptions that were in flight. Rejecting an already
            // established subscription is a no-op.
            (_a = this.oldSubscriptions) === null || _a === void 0 ? void 0 : _a.forEach((info) => info.reject(connectionLost()));
        }
        _genCmdId() {
            return ++this.commandId;
        }
    }

    const genClientId = () => `${location.protocol}//${location.host}/`;
    const genExpires = (expires_in) => {
        return expires_in * 1000 + Date.now();
    };
    const OAUTH_STATE_STORAGE_PREFIX = "hass_oauth_state_";
    function base64UrlEncode(value) {
        return btoa(String.fromCharCode(...value))
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
    }
    async function supportsPkce(hassUrl) {
        if (!crypto.subtle) {
            return false;
        }
        try {
            const response = await fetch(`${hassUrl}/.well-known/oauth-authorization-server`);
            if (!response.ok) {
                return false;
            }
            const metadata = await response.json();
            return (Array.isArray(metadata === null || metadata === void 0 ? void 0 : metadata.code_challenge_methods_supported) &&
                metadata.code_challenge_methods_supported.includes("S256"));
        }
        catch (_err) {
            return false;
        }
    }
    function genRedirectUrl() {
        // Get current url but without # part.
        const { protocol, host, pathname, search } = location;
        return `${protocol}//${host}${pathname}${search}`;
    }
    function genAuthorizeUrl(hassUrl, clientId, redirectUrl, state, codeChallenge) {
        let authorizeUrl = `${hassUrl}/auth/authorize?response_type=code&redirect_uri=${encodeURIComponent(redirectUrl)}`;
        if (clientId !== null) {
            authorizeUrl += `&client_id=${encodeURIComponent(clientId)}`;
        }
        if (state) {
            authorizeUrl += `&state=${encodeURIComponent(state)}`;
        }
        if (codeChallenge !== undefined) {
            authorizeUrl += `&code_challenge=${encodeURIComponent(codeChallenge)}`;
            authorizeUrl += "&code_challenge_method=S256";
        }
        return authorizeUrl;
    }
    async function redirectAuthorize(hassUrl, clientId, redirectUrl) {
        // Add either ?auth_callback=1 or &auth_callback=1
        redirectUrl += (redirectUrl.includes("?") ? "&" : "?") + "auth_callback=1";
        const state = { hassUrl, clientId };
        let authorizationState = encodeOAuthState(state);
        let codeChallenge;
        if (await supportsPkce(hassUrl)) {
            const codeVerifier = base64UrlEncode(crypto.getRandomValues(new Uint8Array(64)));
            const nonce = base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
            codeChallenge = base64UrlEncode(new Uint8Array(digest));
            authorizationState = encodeOAuthState(Object.assign(Object.assign({}, state), { nonce }));
            sessionStorage.setItem(`${OAUTH_STATE_STORAGE_PREFIX}${nonce}`, JSON.stringify({
                codeVerifier,
                state: authorizationState,
            }));
        }
        document.location.href = genAuthorizeUrl(hassUrl, clientId, redirectUrl, authorizationState, codeChallenge);
    }
    async function tokenRequest(hassUrl, clientId, data) {
        // Browsers don't allow fetching tokens from https -> http.
        // Throw an error because it's a pain to debug this.
        // Guard against not working in node.
        const l = typeof location !== "undefined" && location;
        if (l && l.protocol === "https:") {
            // Ensure that the hassUrl is hosted on https.
            const a = document.createElement("a");
            a.href = hassUrl;
            if (a.protocol === "http:" && a.hostname !== "localhost") {
                throw ERR_INVALID_HTTPS_TO_HTTP;
            }
        }
        const formData = new FormData();
        if (clientId !== null) {
            formData.append("client_id", clientId);
        }
        Object.keys(data).forEach((key) => {
            const value = data[key];
            if (value !== undefined) {
                formData.append(key, value);
            }
        });
        const resp = await fetch(`${hassUrl}/auth/token`, {
            method: "POST",
            credentials: "same-origin",
            body: formData,
        });
        if (!resp.ok) {
            throw resp.status === 400 /* auth invalid */ ||
                resp.status === 403 /* user not active */
                ? ERR_INVALID_AUTH
                : new Error("Unable to fetch tokens");
        }
        const tokens = await resp.json();
        tokens.hassUrl = hassUrl;
        tokens.clientId = clientId;
        tokens.expires = genExpires(tokens.expires_in);
        return tokens;
    }
    function fetchToken(hassUrl, clientId, code, codeVerifier) {
        return tokenRequest(hassUrl, clientId, {
            code,
            code_verifier: codeVerifier,
            grant_type: "authorization_code",
        });
    }
    function encodeOAuthState(state) {
        return btoa(JSON.stringify(state));
    }
    function decodeOAuthState(encoded) {
        return JSON.parse(atob(encoded));
    }
    class Auth {
        constructor(data, saveTokens) {
            this.data = data;
            this._saveTokens = saveTokens;
        }
        get wsUrl() {
            // Convert from http:// -> ws://, https:// -> wss://
            return `ws${this.data.hassUrl.substr(4)}/api/websocket`;
        }
        get accessToken() {
            return this.data.access_token;
        }
        get expired() {
            return Date.now() > this.data.expires;
        }
        /**
         * Refresh the access token.
         */
        async refreshAccessToken() {
            if (!this.data.refresh_token)
                throw new Error("No refresh_token");
            const data = await tokenRequest(this.data.hassUrl, this.data.clientId, {
                grant_type: "refresh_token",
                refresh_token: this.data.refresh_token,
            });
            // The server may omit the refresh token, the current one then stays valid.
            if (!data.refresh_token)
                data.refresh_token = this.data.refresh_token;
            this.data = data;
            if (this._saveTokens)
                this._saveTokens(data);
        }
        /**
         * Revoke the refresh & access tokens.
         */
        async revoke() {
            if (!this.data.refresh_token)
                throw new Error("No refresh_token to revoke");
            const formData = new FormData();
            formData.append("token", this.data.refresh_token);
            // There is no error checking, as revoke will always return 200
            await fetch(`${this.data.hassUrl}/auth/revoke`, {
                method: "POST",
                credentials: "same-origin",
                body: formData,
            });
            if (this._saveTokens) {
                this._saveTokens(null);
            }
        }
    }
    // The paths we append start with a slash.
    const stripTrailingSlash = (url) => url[url.length - 1] === "/" ? url.slice(0, -1) : url;
    function createLongLivedTokenAuth(hassUrl, access_token) {
        return new Auth({
            hassUrl: stripTrailingSlash(hassUrl),
            clientId: null,
            expires: Date.now() + 1e11,
            refresh_token: "",
            access_token,
            expires_in: 1e11,
        });
    }
    async function getAuth(options = {}) {
        let data;
        const hassUrl = options.hassUrl && stripTrailingSlash(options.hassUrl);
        const clientId = options.clientId !== undefined ? options.clientId : genClientId();
        const limitHassInstance = options.limitHassInstance === true;
        // Use auth code if it was passed in
        if (options.authCode && hassUrl) {
            data = await fetchToken(hassUrl, clientId, options.authCode);
            if (options.saveTokens) {
                options.saveTokens(data);
            }
        }
        // Check if we came back from an authorize redirect
        if (!data) {
            const query = parseQuery(location.search.substr(1));
            // Check if we got redirected here from authorize page
            if ("auth_callback" in query) {
                // Restore state
                const state = decodeOAuthState(query.state);
                if (limitHassInstance &&
                    (state.hassUrl !== hassUrl || state.clientId !== clientId)) {
                    throw ERR_INVALID_AUTH_CALLBACK;
                }
                let storedState = null;
                if (state.nonce !== undefined) {
                    const storageKey = `${OAUTH_STATE_STORAGE_PREFIX}${state.nonce}`;
                    try {
                        const storedValue = sessionStorage.getItem(storageKey);
                        sessionStorage.removeItem(storageKey);
                        storedState = JSON.parse(storedValue);
                    }
                    catch (_err) {
                        throw ERR_INVALID_AUTH_CALLBACK;
                    }
                    if ((storedState === null || storedState === void 0 ? void 0 : storedState.state) !== query.state) {
                        throw ERR_INVALID_AUTH_CALLBACK;
                    }
                }
                data = await fetchToken(state.hassUrl, state.clientId, query.code, storedState === null || storedState === void 0 ? void 0 : storedState.codeVerifier);
                if (options.saveTokens) {
                    options.saveTokens(data);
                }
            }
        }
        // Check for stored tokens
        if (!data && options.loadTokens) {
            data = await options.loadTokens();
        }
        // If the token is for another url, ignore it
        if (data && (hassUrl === undefined || data.hassUrl === hassUrl)) {
            return new Auth(data, options.saveTokens);
        }
        if (hassUrl === undefined) {
            throw ERR_HASS_HOST_REQUIRED;
        }
        // If no tokens found but a hassUrl was passed in, let's go get some tokens!
        await redirectAuthorize(hassUrl, clientId, options.redirectUrl || genRedirectUrl());
        // Just don't resolve while we navigate to next page
        return new Promise(() => { });
    }

    const createStore = (state) => {
        let listeners = [];
        function unsubscribe(listener) {
            let out = [];
            for (let i = 0; i < listeners.length; i++) {
                if (listeners[i] === listener) {
                    listener = null;
                }
                else {
                    out.push(listeners[i]);
                }
            }
            listeners = out;
        }
        function setState(update, overwrite, notify = true) {
            state = overwrite ? update : Object.assign(Object.assign({}, state), update);
            if (!notify) {
                return;
            }
            let currentListeners = listeners;
            for (let i = 0; i < currentListeners.length; i++) {
                currentListeners[i](state);
            }
        }
        /**
         * An observable state container, returned from {@link createStore}
         * @name store
         */
        return {
            get state() {
                return state;
            },
            /**
             * Create a bound copy of the given action function.
             * The bound returned function invokes action() and persists the result back to the store.
             * If the return value of `action` is a Promise, the resolved value will be used as state.
             * @param {Function} action	An action of the form `action(state, ...args) -> stateUpdate`
             * @returns {Function} boundAction()
             */
            action(action) {
                function apply(result) {
                    setState(result, false);
                }
                // Note: perf tests verifying this implementation: https://esbench.com/bench/5a295e6299634800a0349500
                return function () {
                    let args = [state];
                    for (let i = 0; i < arguments.length; i++)
                        args.push(arguments[i]);
                    // @ts-ignore
                    let ret = action.apply(this, args);
                    if (ret != null) {
                        return ret instanceof Promise ? ret.then(apply) : apply(ret);
                    }
                };
            },
            /**
             * Apply a partial state object to the current state, invoking registered listeners.
             * @param {Object} update				An object with properties to be merged into state
             * @param {Boolean} [overwrite=false]	If `true`, update will replace state instead of being merged into it
             * @param {Boolean} [notify=true]	If `false`, listeners are not called
             */
            setState,
            clearState() {
                state = undefined;
            },
            /**
             * Register a listener function to be called whenever state is changed. Returns an `unsubscribe()` function.
             * @param {Function} listener	A function to call when state changes. Gets passed the new state.
             * @returns {Function} unsubscribe()
             */
            subscribe(listener) {
                listeners.push(listener);
                return () => {
                    unsubscribe(listener);
                };
            },
            // /**
            //  * Remove a previously-registered listener function.
            //  * @param {Function} listener	The callback previously passed to `subscribe()` that should be removed.
            //  * @function
            //  */
            // unsubscribe,
        };
    };

    // Time to wait to unsubscribe from updates after last subscriber unsubscribes
    const UNSUB_GRACE_PERIOD$1 = 5000; // 5 seconds
    /**
     *
     * @param conn connection
     * @param key the key to store it on the connection. Must be unique for each collection.
     * @param fetchCollection fetch the current state. If undefined assumes subscribeUpdates receives current state
     * @param subscribeUpdates subscribe to updates on the current state
     * @returns
     */
    const getCollection = (conn, key, fetchCollection, subscribeUpdates, options = { unsubGrace: true }) => {
        // @ts-ignore
        if (conn[key]) {
            // @ts-ignore
            return conn[key];
        }
        let active = 0;
        let unsubProm;
        let unsubTimer;
        let store = createStore();
        const refresh = () => {
            if (!fetchCollection) {
                throw new Error("Collection does not support refresh");
            }
            return fetchCollection(conn).then((state) => store.setState(state, true));
        };
        const refreshSwallow = () => refresh().catch((err) => {
            // Swallow errors if socket is connecting, closing or closed.
            // We will automatically call refresh again when we re-establish the connection.
            if (conn.connected) {
                throw err;
            }
        });
        const setupUpdateSubscription = () => {
            if (unsubTimer !== undefined) {
                clearTimeout(unsubTimer);
                unsubTimer = undefined;
                return;
            }
            if (subscribeUpdates) {
                unsubProm = subscribeUpdates(conn, store);
                // The subscription is gone when the connection is closed for good.
                unsubProm.catch((err) => {
                    if (!isConnectionLost(err)) {
                        throw err;
                    }
                });
            }
            if (fetchCollection) {
                // Fetch when connection re-established.
                conn.addEventListener("ready", refreshSwallow);
                refreshSwallow();
            }
            conn.addEventListener("disconnected", handleDisconnect);
        };
        const teardownUpdateSubscription = () => {
            unsubTimer = undefined;
            // Unsubscribe from changes
            if (unsubProm)
                unsubProm.then((unsub) => {
                    unsub();
                }, () => undefined);
            store.clearState();
            conn.removeEventListener("ready", refreshSwallow);
            conn.removeEventListener("disconnected", handleDisconnect);
        };
        const scheduleTeardownUpdateSubscription = () => {
            unsubTimer = setTimeout(teardownUpdateSubscription, UNSUB_GRACE_PERIOD$1);
        };
        const handleDisconnect = () => {
            // If we're going to unsubscribe and then lose connection,
            // just unsubscribe immediately.
            if (unsubTimer) {
                clearTimeout(unsubTimer);
                teardownUpdateSubscription();
            }
        };
        // @ts-ignore
        conn[key] = {
            get state() {
                return store.state;
            },
            refresh,
            subscribe(subscriber) {
                active++;
                // If this was the first subscriber, attach collection
                if (active === 1) {
                    setupUpdateSubscription();
                }
                const unsub = store.subscribe(subscriber);
                let initialTimer;
                if (store.state !== undefined) {
                    // Don't call it right away so that caller has time
                    // to initialize all the things.
                    // Unsubscribing clears the timer, and teardown needs this subscriber
                    // gone first, so the state is still there when it fires.
                    initialTimer = setTimeout(() => {
                        initialTimer = undefined;
                        subscriber(store.state);
                    }, 0);
                }
                let unsubscribed = false;
                return () => {
                    // Cleanup code tends to run twice, don't let that drive active negative.
                    if (unsubscribed) {
                        return;
                    }
                    unsubscribed = true;
                    clearTimeout(initialTimer);
                    unsub();
                    active--;
                    if (!active) {
                        options.unsubGrace
                            ? scheduleTeardownUpdateSubscription()
                            : teardownUpdateSubscription();
                    }
                };
            },
        };
        // @ts-ignore
        return conn[key];
    };
    // Legacy name. It gets a collection and subscribes.
    const createCollection = (key, fetchCollection, subscribeUpdates, conn, onChange) => getCollection(conn, key, fetchCollection, subscribeUpdates).subscribe(onChange);

    const getStates = (connection) => connection.sendMessagePromise(states());
    const getServices = (connection) => connection.sendMessagePromise(services());
    const getConfig = (connection) => connection.sendMessagePromise(config());
    const getUser = (connection) => connection.sendMessagePromise(user());
    const callService = (connection, domain, service, serviceData, target, returnResponse) => connection.sendMessagePromise(callService$1(domain, service, serviceData, target, returnResponse));

    function processComponentLoaded(state, event) {
        if (state === undefined)
            return null;
        return {
            components: state.components.concat(event.data.component),
        };
    }
    const fetchConfig = (conn) => getConfig(conn);
    const subscribeUpdates$1 = (conn, store) => Promise.all([
        conn.subscribeEvents(store.action(processComponentLoaded), "component_loaded"),
        conn.subscribeEvents(() => fetchConfig(conn)
            .then((config) => store.setState(config, true))
            .catch((err) => {
            if (!isConnectionLost(err)) {
                throw err;
            }
        }), "core_config_updated"),
    ]).then((unsubs) => () => unsubs.forEach((unsub) => unsub()));
    const configColl = (conn) => getCollection(conn, "_cnf", fetchConfig, subscribeUpdates$1);
    const subscribeConfig = (conn, onChange) => configColl(conn).subscribe(onChange);
    const STATE_NOT_RUNNING = "NOT_RUNNING";
    const STATE_STARTING = "STARTING";
    const STATE_RUNNING = "RUNNING";
    const STATE_STOPPING = "STOPPING";
    const STATE_FINAL_WRITE = "FINAL_WRITE";

    // Time to wait for more registrations before fetching all services again
    const FETCH_DEBOUNCE = 5000; // 5 seconds
    function processServiceRegistered(store, event, scheduleFetch) {
        var _a;
        const state = store.state;
        if (state === undefined)
            return;
        const { domain, service } = event.data;
        if (!((_a = state[domain]) === null || _a === void 0 ? void 0 : _a[service])) {
            const domainInfo = Object.assign(Object.assign({}, state[domain]), { [service]: { description: "", fields: {} } });
            store.setState({ [domain]: domainInfo });
        }
        scheduleFetch();
    }
    function processServiceRemoved(state, event) {
        if (state === undefined)
            return null;
        const { domain, service } = event.data;
        const curDomainInfo = state[domain];
        if (!curDomainInfo || !(service in curDomainInfo))
            return null;
        const domainInfo = {};
        Object.keys(curDomainInfo).forEach((sKey) => {
            if (sKey !== service)
                domainInfo[sKey] = curDomainInfo[sKey];
        });
        return { [domain]: domainInfo };
    }
    const fetchServices = (conn) => getServices(conn);
    const subscribeUpdates = (conn, store) => {
        // One debounced fetch per collection, so connections don't share a timer
        // and tearing the collection down can cancel a pending fetch.
        let fetchTimer;
        // Set on teardown. A fetch that is already in flight must not write into
        // the cleared store, the next subscriber would start from stale state.
        let disposed = false;
        const scheduleFetch = () => {
            if (disposed) {
                return;
            }
            clearTimeout(fetchTimer);
            fetchTimer = setTimeout(() => {
                fetchTimer = undefined;
                fetchServices(conn)
                    .then((services) => {
                    if (!disposed) {
                        store.setState(services, true);
                    }
                })
                    .catch((err) => {
                    // The collection refreshes itself once the connection is back.
                    if (!isConnectionLost(err)) {
                        throw err;
                    }
                });
            }, FETCH_DEBOUNCE);
        };
        return Promise.all([
            conn.subscribeEvents((ev) => processServiceRegistered(store, ev, scheduleFetch), "service_registered"),
            conn.subscribeEvents(store.action(processServiceRemoved), "service_removed"),
        ]).then((unsubs) => () => {
            disposed = true;
            clearTimeout(fetchTimer);
            unsubs.forEach((fn) => fn());
        });
    };
    const servicesColl = (conn) => getCollection(conn, "_srv", fetchServices, subscribeUpdates);
    const subscribeServices = (conn, onChange) => servicesColl(conn).subscribe(onChange);

    const hasOwn = Object.prototype.hasOwnProperty;
    function copyAttributes(target, source, removed) {
        if (!source)
            return;
        for (const key in source) {
            if (!hasOwn.call(source, key) || removed.has(key))
                continue;
            if (key === "__proto__") {
                Object.defineProperty(target, key, {
                    value: source[key],
                    enumerable: true,
                    configurable: true,
                    writable: true,
                });
            }
            else {
                target[key] = source[key];
            }
        }
    }
    function updateAttributes(current, toAdd, toRemove) {
        if (!toRemove) {
            return toAdd ? Object.assign(Object.assign({}, current), toAdd) : current;
        }
        const removed = new Set();
        for (const key of toRemove) {
            removed.add(String(key));
        }
        const next = {};
        copyAttributes(next, current, removed);
        copyAttributes(next, toAdd, removed);
        return next;
    }
    const UNSUB_GRACE_PERIOD = 5000;
    const EMPTY_MAP = new Map();
    const toState = (entityId, newState) => {
        const last_changed = new Date(newState.lc * 1000).toISOString();
        return {
            entity_id: entityId,
            state: newState.s,
            attributes: newState.a,
            context: typeof newState.c === "string"
                ? { id: newState.c, parent_id: null, user_id: null }
                : newState.c,
            last_changed: last_changed,
            last_updated: newState.lu && newState.lu !== newState.lc
                ? new Date(newState.lu * 1000).toISOString()
                : last_changed,
        };
    };
    const applyDiff = (current, diff) => {
        const entityState = Object.assign({}, current);
        const { "+": toAdd, "-": toRemove } = diff;
        if (toAdd) {
            if (toAdd.s !== undefined) {
                entityState.state = toAdd.s;
            }
            if (toAdd.c) {
                if (typeof toAdd.c === "string") {
                    entityState.context = Object.assign(Object.assign({}, entityState.context), { id: toAdd.c });
                }
                else {
                    entityState.context = Object.assign(Object.assign({}, entityState.context), toAdd.c);
                }
            }
            if (toAdd.lc) {
                entityState.last_updated = entityState.last_changed = new Date(toAdd.lc * 1000).toISOString();
            }
            else if (toAdd.lu) {
                entityState.last_updated = new Date(toAdd.lu * 1000).toISOString();
            }
        }
        const addedAttrs = toAdd === null || toAdd === void 0 ? void 0 : toAdd.a;
        const removedAttrs = toRemove === null || toRemove === void 0 ? void 0 : toRemove.a;
        if (addedAttrs || removedAttrs) {
            entityState.attributes = updateAttributes(entityState.attributes, addedAttrs, removedAttrs);
        }
        return entityState;
    };
    const STORE_KEY = "_entStore";
    const LEGACY_COLL_KEY = "_ent";
    const createEntityStatesStore = (conn, batchUpdates) => {
        const states = new Map();
        const listeners = new Set();
        let ready = false;
        let version = 0;
        let generation = 0;
        let replaceNext = true;
        let batchReplace = false;
        let batchChanged = new Map();
        let flushScheduled = false;
        let unsubProm;
        let unsubTimer;
        const flush = () => {
            flushScheduled = false;
            if (!batchReplace && !batchChanged.size)
                return;
            const change = batchReplace
                ? { replace: true, changed: EMPTY_MAP }
                : { replace: false, changed: batchChanged };
            if (!batchReplace)
                batchChanged = new Map();
            batchReplace = false;
            for (const entry of [...listeners]) {
                if (!listeners.has(entry))
                    continue;
                let entryChange = change;
                if (!entry.initialized) {
                    clearTimeout(entry.initialTimer);
                    entry.initialTimer = undefined;
                    entry.initialized = true;
                    entryChange = { replace: true, changed: EMPTY_MAP };
                }
                try {
                    entry.listener(states, entryChange);
                }
                catch (err) {
                    Promise.reject(err);
                }
            }
        };
        const publish = () => {
            if (!batchReplace && !batchChanged.size)
                return;
            if (!batchUpdates) {
                flush();
                return;
            }
            if (flushScheduled)
                return;
            flushScheduled = true;
            Promise.resolve().then(flush);
        };
        const beginReplace = () => {
            replaceNext = false;
            states.clear();
            ready = true;
            version++;
            batchReplace = true;
            if (batchChanged.size)
                batchChanged = new Map();
        };
        const set = (entityId, next) => {
            if (!batchReplace && !batchChanged.has(entityId)) {
                batchChanged.set(entityId, states.get(entityId));
            }
            states.set(entityId, next);
            version++;
        };
        const remove = (entityId) => {
            if (!states.has(entityId))
                return;
            if (!batchReplace) {
                if (!batchChanged.has(entityId)) {
                    batchChanged.set(entityId, states.get(entityId));
                }
                else if (batchChanged.get(entityId) === undefined) {
                    batchChanged.delete(entityId);
                }
            }
            states.delete(entityId);
            version++;
        };
        const applyUpdates = (updates) => {
            try {
                if (replaceNext)
                    beginReplace();
                if (updates.a) {
                    for (const entityId in updates.a) {
                        if (!hasOwn.call(updates.a, entityId))
                            continue;
                        set(entityId, toState(entityId, updates.a[entityId]));
                    }
                }
                if (updates.r) {
                    for (const entityId of updates.r) {
                        remove(entityId);
                    }
                }
                if (updates.c) {
                    for (const entityId in updates.c) {
                        if (!hasOwn.call(updates.c, entityId))
                            continue;
                        const current = states.get(entityId);
                        if (!current) {
                            console.warn("Received state update for unknown entity", entityId);
                            continue;
                        }
                        set(entityId, applyDiff(current, updates.c[entityId]));
                    }
                }
            }
            finally {
                publish();
            }
        };
        const markReplace = () => {
            replaceNext = true;
        };
        const refreshLegacy = () => {
            const gen = generation;
            return getStates(conn).then((result) => {
                if (gen !== generation)
                    return;
                beginReplace();
                for (const state of result) {
                    states.set(state.entity_id, state);
                }
                publish();
            });
        };
        const legacySubscribeUpdates = async (gen) => {
            const fetchStates = () => getStates(conn).then((result) => {
                if (gen !== generation)
                    return;
                beginReplace();
                for (const state of result) {
                    states.set(state.entity_id, state);
                }
                publish();
            }, (err) => {
                if (conn.connected)
                    throw err;
            });
            const unsub = await conn.subscribeEvents((ev) => {
                if (gen !== generation || !ready)
                    return;
                const { entity_id, new_state } = ev.data;
                if (new_state) {
                    set(new_state.entity_id, new_state);
                }
                else {
                    remove(entity_id);
                }
                publish();
            }, "state_changed");
            if (gen !== generation) {
                void unsub();
                return () => undefined;
            }
            conn.addEventListener("ready", fetchStates);
            fetchStates();
            return () => {
                conn.removeEventListener("ready", fetchStates);
                return unsub();
            };
        };
        const setup = () => {
            const gen = ++generation;
            replaceNext = true;
            conn.addEventListener("disconnected", handleDisconnect);
            if (atLeastHaVersion(conn.haVersion, 2022, 4, 0)) {
                conn.addEventListener("ready", markReplace);
                unsubProm = conn.subscribeMessage((updates) => {
                    if (gen === generation)
                        applyUpdates(updates);
                }, { type: "subscribe_entities" });
            }
            else {
                unsubProm = legacySubscribeUpdates(gen);
            }
            unsubProm.catch((err) => {
                if (!isConnectionLost(err))
                    throw err;
            });
        };
        const teardown = () => {
            unsubTimer = undefined;
            generation++;
            unsubProm === null || unsubProm === void 0 ? void 0 : unsubProm.then((unsub) => unsub()).catch(() => undefined);
            unsubProm = undefined;
            conn.removeEventListener("ready", markReplace);
            conn.removeEventListener("disconnected", handleDisconnect);
            states.clear();
            ready = false;
            version++;
            batchReplace = false;
            if (batchChanged.size)
                batchChanged = new Map();
        };
        const handleDisconnect = () => {
            if (unsubTimer !== undefined) {
                clearTimeout(unsubTimer);
                teardown();
            }
        };
        const store = {
            states,
            get ready() {
                return ready;
            },
            subscribe(listener) {
                const entry = {
                    listener,
                    initialized: !ready || batchReplace,
                };
                listeners.add(entry);
                if (listeners.size === 1) {
                    if (unsubTimer !== undefined) {
                        clearTimeout(unsubTimer);
                        unsubTimer = undefined;
                    }
                    else {
                        setup();
                    }
                }
                if (!entry.initialized) {
                    entry.initialTimer = setTimeout(() => {
                        entry.initialTimer = undefined;
                        if (ready && listeners.has(entry)) {
                            entry.initialized = true;
                            listener(states, { replace: true, changed: EMPTY_MAP });
                        }
                    }, 0);
                }
                return () => {
                    if (!listeners.delete(entry))
                        return;
                    clearTimeout(entry.initialTimer);
                    if (!listeners.size) {
                        unsubTimer = setTimeout(teardown, UNSUB_GRACE_PERIOD);
                    }
                };
            },
        };
        return {
            store,
            batchUpdates,
            getVersion: () => version,
            refreshLegacy,
        };
    };
    const getInternalEntityStatesStore = (conn, options) => {
        var _a;
        const connRecord = conn;
        let entry = connRecord[STORE_KEY];
        if (!entry) {
            const batchUpdates = (_a = options === null || options === void 0 ? void 0 : options.batchUpdates) !== null && _a !== void 0 ? _a : false;
            entry = createEntityStatesStore(conn, batchUpdates);
            connRecord[STORE_KEY] = entry;
        }
        else if ((options === null || options === void 0 ? void 0 : options.batchUpdates) !== undefined &&
            entry.batchUpdates !== options.batchUpdates) {
            console.warn(`Entity states store already exists with batchUpdates: ${entry.batchUpdates}, ignoring batchUpdates: ${options.batchUpdates}`);
        }
        return entry;
    };
    const getEntityStatesStore = (conn, options) => getInternalEntityStatesStore(conn, options).store;
    // Above V8's fast-properties limit (1,020 keys), plain objects drop into
    // dictionary mode where rebuilding from the Map beats spreading the old record.
    const FAST_PROPS_LIMIT = 1020;
    const mapToRecord = (states) => {
        const record = {};
        for (const [id, state] of states) {
            record[id] = state;
        }
        return record;
    };
    const toRecord = (states, current, change) => {
        if (change.replace || !current || states.size > FAST_PROPS_LIMIT) {
            return mapToRecord(states);
        }
        for (const id of change.changed.keys()) {
            if (!states.has(id)) {
                return mapToRecord(states);
            }
        }
        const next = Object.assign({}, current);
        for (const id of change.changed.keys()) {
            next[id] = states.get(id);
        }
        return next;
    };
    const createLegacyEntityStatesColl = (conn, entry) => {
        const { store } = entry;
        const listeners = new Set();
        let current;
        let currentVersion = -1;
        let cached;
        let cachedVersion = -1;
        let unsubStore;
        return {
            get state() {
                if (!store.ready) {
                    cached = undefined;
                    return undefined;
                }
                const ver = entry.getVersion();
                if (current !== undefined && currentVersion === ver) {
                    return current;
                }
                if (cached === undefined || cachedVersion !== ver) {
                    cached = mapToRecord(store.states);
                    cachedVersion = ver;
                }
                return cached;
            },
            refresh() {
                if (atLeastHaVersion(conn.haVersion, 2022, 4, 0)) {
                    throw new Error("Collection does not support refresh");
                }
                return entry.refreshLegacy();
            },
            subscribe(listener) {
                const listenerEntry = { listener };
                listeners.add(listenerEntry);
                if (listeners.size === 1) {
                    unsubStore = store.subscribe((states, change) => {
                        cached = undefined;
                        const record = (current = toRecord(states, current, change));
                        currentVersion = entry.getVersion();
                        for (const item of [...listeners]) {
                            if (!listeners.has(item))
                                continue;
                            clearTimeout(item.initialTimer);
                            item.initialTimer = undefined;
                            try {
                                item.listener(record);
                            }
                            catch (err) {
                                Promise.reject(err);
                            }
                        }
                    });
                }
                else if (current !== undefined) {
                    listenerEntry.initialTimer = setTimeout(() => {
                        listenerEntry.initialTimer = undefined;
                        if (current !== undefined && listeners.has(listenerEntry)) {
                            listener(current);
                        }
                    }, 0);
                }
                return () => {
                    if (!listeners.delete(listenerEntry))
                        return;
                    clearTimeout(listenerEntry.initialTimer);
                    if (!listeners.size) {
                        unsubStore === null || unsubStore === void 0 ? void 0 : unsubStore();
                        unsubStore = undefined;
                        current = undefined;
                        currentVersion = -1;
                        cached = undefined;
                    }
                };
            },
        };
    };
    /** @deprecated Use getEntityStatesStore */
    const entityStatesColl = (conn, options) => {
        const entry = getInternalEntityStatesStore(conn, options);
        const connRecord = conn;
        let coll = connRecord[LEGACY_COLL_KEY];
        if (!coll) {
            coll = createLegacyEntityStatesColl(conn, entry);
            connRecord[LEGACY_COLL_KEY] = coll;
        }
        return coll;
    };
    /** @deprecated Use getEntityStatesStore */
    const subscribeEntityStates = (conn, onChange, options) => entityStatesColl(conn, options).subscribe(onChange);
    /** @deprecated Use getEntityStatesStore */
    const entitiesColl = entityStatesColl;
    /** @deprecated Use getEntityStatesStore */
    const subscribeEntities = subscribeEntityStates;

    // JS extensions in imports allow tsc output to be consumed by browsers.
    async function createConnection(options) {
        const connOptions = Object.assign({ setupRetry: 0, createSocket }, options);
        const socket = await connOptions.createSocket(connOptions);
        const conn = new Connection(socket, connOptions);
        return conn;
    }

    exports.Auth = Auth;
    exports.Connection = Connection;
    exports.ERR_CANNOT_CONNECT = ERR_CANNOT_CONNECT;
    exports.ERR_CONNECTION_LOST = ERR_CONNECTION_LOST;
    exports.ERR_HASS_HOST_REQUIRED = ERR_HASS_HOST_REQUIRED;
    exports.ERR_INVALID_AUTH = ERR_INVALID_AUTH;
    exports.ERR_INVALID_AUTH_CALLBACK = ERR_INVALID_AUTH_CALLBACK;
    exports.ERR_INVALID_HTTPS_TO_HTTP = ERR_INVALID_HTTPS_TO_HTTP;
    exports.MSG_TYPE_AUTH_INVALID = MSG_TYPE_AUTH_INVALID;
    exports.MSG_TYPE_AUTH_OK = MSG_TYPE_AUTH_OK;
    exports.MSG_TYPE_AUTH_REQUIRED = MSG_TYPE_AUTH_REQUIRED;
    exports.STATE_FINAL_WRITE = STATE_FINAL_WRITE;
    exports.STATE_NOT_RUNNING = STATE_NOT_RUNNING;
    exports.STATE_RUNNING = STATE_RUNNING;
    exports.STATE_STARTING = STATE_STARTING;
    exports.STATE_STOPPING = STATE_STOPPING;
    exports.callService = callService;
    exports.configColl = configColl;
    exports.createCollection = createCollection;
    exports.createConnection = createConnection;
    exports.createLongLivedTokenAuth = createLongLivedTokenAuth;
    exports.createSocket = createSocket;
    exports.createStore = createStore;
    exports.entitiesColl = entitiesColl;
    exports.entityStatesColl = entityStatesColl;
    exports.genClientId = genClientId;
    exports.genExpires = genExpires;
    exports.getAuth = getAuth;
    exports.getCollection = getCollection;
    exports.getConfig = getConfig;
    exports.getEntityStatesStore = getEntityStatesStore;
    exports.getServices = getServices;
    exports.getStates = getStates;
    exports.getUser = getUser;
    exports.isConnectionLost = isConnectionLost;
    exports.servicesColl = servicesColl;
    exports.subscribeConfig = subscribeConfig;
    exports.subscribeEntities = subscribeEntities;
    exports.subscribeEntityStates = subscribeEntityStates;
    exports.subscribeServices = subscribeServices;

}));
