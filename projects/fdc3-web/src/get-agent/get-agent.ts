/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import {
    AgentError,
    BrowserTypes,
    DesktopAgent,
    DesktopAgentDetails,
    GetAgentParams,
    GetAgentType,
    LogLevel,
    WebDesktopAgentType,
} from '@finos/fdc3';
import { DesktopAgentFactory } from '../agent/index.js';
import { DEFAULT_AGENT_DISCOVERY_TIMEOUT, FDC3_READY_EVENT } from '../constants.js';
import { IProxyMessagingProvider } from '../contracts.js';
import {
    createLogger,
    discoverProxyCandidates,
    generateHelloMessage,
    generateValidateIdentityMessage,
    getDesktopAgentDetails,
    isWCPFailedResponse,
    isWCPHandshake,
    isWCPLoadUrl,
    isWCPSuccessResponse,
    setDesktopAgentDetails,
} from '../helpers/index.js';
import { DefaultProxyMessagingProvider } from '../messaging-provider/index.js';

/**
 * Details of an established Desktop Agent Proxy connection, gathered during the discovery step of
 * the Web Connection Protocol and consumed by the identity validation step.
 */
type ProxyConnection = {
    messagePort: MessagePort;
    agentType: WebDesktopAgentType;
    /** URL loaded into a hidden iframe to establish the connection (WCP2LoadUrl / persisted reconnection). */
    agentUrl?: string;
};

/**
 * The outcome of the discovery step (WCP step 1.2): either a Desktop Agent Preload interface was found,
 * or the first correct response was received from a candidate window (a WCP3Handshake carrying a
 * MessagePort, or a WCP2LoadUrl asking for an agent URL to be loaded into a hidden iframe).
 */
type DiscoveryResult =
    | { kind: 'preload'; agent: DesktopAgent }
    | { kind: 'handshake'; messagePort: MessagePort }
    | { kind: 'loadUrl'; iframeUrl: string };

type DiscoveryOptions = {
    /** look for a Desktop Agent Preload interface at window.fdc3 / via the fdc3Ready event */
    preload: boolean;
    /** windows to send a WCP1Hello to. An empty array disables Desktop Agent Proxy discovery */
    candidates: Window[];
    /** only accept responses whose MessageEvent.source is this window (when the event has a source) */
    expectedSource?: Window;
};

/**
 * subsequent calls to getAgent just return this promise.
 * The first call to get agent "wins" and it's parameters are used to create the agent.
 * any parameters on subsequent calls are ignored
 */
let agentPromise: Promise<DesktopAgent> | undefined;

/**
 * Function used to retrieve an FDC3 Desktop Agent API instance, which
 * supports the discovery of a Desktop Agent Preload (a container-injected
 * API implementation) or a Desktop Agent Proxy (a Browser-based Desktop Agent
 * running in another window or frame). Finally, if no Desktop Agent is found,
 * a failover function may be supplied by app allowing it to start or otherwise
 * connect to a Desktop Agent (e.g. by loading a proprietary adaptor that
 * returns a `DesktopAgent` implementation or by creating a window or iframe of
 * its own that will provide a Desktop Agent Proxy.
 *
 * @param {GetAgentParams} params Optional parameters object, which
 * may include a URL to use for the app's identity, other settings
 * that affect the behavior of the getAgent() function and a `failover`
 * function that should be run if a Desktop Agent is not detected.
 *
 * @returns A promise that resolves to a DesktopAgent implementation or
 * rejects with an error message from the `AgentError` enumeration if unable to
 * return a Desktop Agent implementation.
 *
 * @example
 * const fdc3 = await getAgent();
 *
 * // OR
 *
 * getAgent({
 *     identityUrl: "https://example.com/path?param=appName#example",
 *     channelSelector: false,
 *     intentResolver: false
 * }).then((fdc3) => {
 *     //do FDC3 stuff here
 * };
 */
export const getAgent: GetAgentType = async (params?: GetAgentParams): Promise<DesktopAgent> => {
    if (agentPromise != null) {
        if (params != null) {
            console.warn(`Parameters passed to getAgent ignored`, params);
            console.warn(
                `Only the parameters called to the first invocation of getAgent are used. After that the same promise is returned to all invocations`,
            );
        }

        return agentPromise;
    }

    const promise = getAgentImpl(params);
    agentPromise = promise;

    // If the connection attempt fails the cached promise is cleared, allowing the app to call getAgent()
    // again to retry (getAgent reference: "Promise Caching")
    promise.catch(() => {
        if (agentPromise === promise) {
            agentPromise = undefined;
        }
    });

    return promise;
};

// Default loggers - will be configured with user options when getAgent is called
let connectionLog = createLogger(getAgent, 'connection');
let proxyLog = createLogger(getAgent, 'proxy');

const getAgentImpl: GetAgentType = async (params?: GetAgentParams): Promise<DesktopAgent> => {
    // Configure logging based on params if available
    if (params?.logLevels) {
        // Create new loggers with custom settings
        connectionLog = createLogger(getAgent, 'connection', params.logLevels);
        proxyLog = createLogger(getAgent, 'proxy', params.logLevels);
    }

    proxyLog(`getAgent called with params:`, LogLevel.DEBUG, params);

    const identityUrl = params?.identityUrl ?? window.location.href;
    const timeoutMs = params?.timeoutMs ?? DEFAULT_AGENT_DISCOVERY_TIMEOUT;

    // WCP Step 1.1: Check SessionStorage for details of a prior connection (e.g. before a navigation
    // or refresh event). When present these are used to reconnect to the same agent and reclaim the
    // same instanceId, and to limit discovery to the previously used mechanism.
    const storedDetails = getDesktopAgentDetails(identityUrl);

    if (storedDetails != null) {
        connectionLog(`found persisted DesktopAgentDetails for ${identityUrl}`, LogLevel.DEBUG, storedDetails);

        const reconnection = reconnect(storedDetails, identityUrl, timeoutMs, params);

        if (reconnection != null) {
            return reconnection;
        }
    }

    // WCP Step 1.2: discover Desktop Agent Preload and Desktop Agent Proxy interfaces in parallel
    const helloMessage = createHelloMessage(identityUrl, params);
    const discovered = await discoverInterface(helloMessage, timeoutMs, {
        preload: true,
        candidates: discoverProxyCandidates(),
    });

    if (discovered != null) {
        return connectToDiscoveredInterface(
            discovered,
            helloMessage,
            WebDesktopAgentType.ProxyParent,
            identityUrl,
            timeoutMs,
            params,
            storedDetails,
        );
    }

    if (params?.failover != null) {
        return runFailover(identityUrl, timeoutMs, params, storedDetails);
    }

    connectionLog(`rejecting as no agent found and no failover function provided`, LogLevel.ERROR);
    return Promise.reject(AgentError.AgentNotFound);
};

/**
 * Reconnects using persisted DesktopAgentDetails (WCP step 1.1), limiting discovery to the mechanism
 * previously used or skipping discovery entirely when an agentUrl was persisted. If the persisted data
 * fails to establish a connection the returned promise rejects with AgentError.AgentNotFound.
 * Returns undefined if the persisted agentType is not recognized, in which case it is ignored.
 */
function reconnect(
    storedDetails: DesktopAgentDetails,
    identityUrl: string,
    timeoutMs: number,
    params: GetAgentParams | undefined,
): Promise<DesktopAgent> | undefined {
    const helloMessage = createHelloMessage(identityUrl, params);

    switch (storedDetails.agentType) {
        case WebDesktopAgentType.Failover:
            // the connection was previously provided by the failover function, so skip discovery and run it again
            if (params?.failover != null) {
                return runFailover(identityUrl, timeoutMs, params, storedDetails);
            }
            connectionLog(`persisted connection used a failover function but none was provided`, LogLevel.ERROR);
            return Promise.reject(AgentError.AgentNotFound);

        case WebDesktopAgentType.Preload:
        case WebDesktopAgentType.ProxyParent:
        case WebDesktopAgentType.ProxyUrl:
            return reconnectViaDiscovery(storedDetails, helloMessage, identityUrl, timeoutMs, params);

        default:
            connectionLog(
                `ignoring persisted DesktopAgentDetails with unknown agentType`,
                LogLevel.WARN,
                storedDetails,
            );
            return undefined;
    }
}

async function reconnectViaDiscovery(
    storedDetails: DesktopAgentDetails,
    helloMessage: BrowserTypes.WebConnectionProtocol1Hello,
    identityUrl: string,
    timeoutMs: number,
    params: GetAgentParams | undefined,
): Promise<DesktopAgent> {
    let connection: ProxyConnection | undefined;

    try {
        if (storedDetails.agentUrl != null) {
            // an agentUrl was persisted - skip discovery and load it into a hidden iframe
            connection = await connectToAgentUrl(helloMessage, storedDetails.agentUrl, timeoutMs);
        } else {
            const discovered = await discoverInterface(helloMessage, timeoutMs, {
                preload: storedDetails.agentType === WebDesktopAgentType.Preload,
                candidates: storedDetails.agentType === WebDesktopAgentType.Preload ? [] : discoverProxyCandidates(),
            });

            if (discovered?.kind === 'preload') {
                persistDirectAgentDetails(discovered.agent, WebDesktopAgentType.Preload, identityUrl);
                return discovered.agent;
            }
            if (discovered?.kind === 'handshake') {
                connection = { messagePort: discovered.messagePort, agentType: WebDesktopAgentType.ProxyParent };
            } else if (discovered?.kind === 'loadUrl') {
                connection = await connectToAgentUrl(helloMessage, discovered.iframeUrl, timeoutMs);
            }
        }
    } catch (error) {
        connectionLog(`failed to reconnect using persisted DesktopAgentDetails`, LogLevel.ERROR, error);
        return Promise.reject(AgentError.AgentNotFound);
    }

    if (connection == null) {
        connectionLog(`unable to reconnect using persisted DesktopAgentDetails`, LogLevel.ERROR, storedDetails);
        return Promise.reject(AgentError.AgentNotFound);
    }

    return createProxyAgent(helloMessage.meta.connectionAttemptUuid, connection, identityUrl, params, storedDetails);
}

/**
 * Completes the connection to an interface located by discovery: a Desktop Agent Preload is returned
 * directly, a WCP3Handshake proceeds to identity validation and a WCP2LoadUrl first loads the agent URL
 * into a hidden iframe (WCP step 1.2, sub-step 4).
 */
async function connectToDiscoveredInterface(
    discovered: DiscoveryResult,
    helloMessage: BrowserTypes.WebConnectionProtocol1Hello,
    agentType: WebDesktopAgentType,
    identityUrl: string,
    timeoutMs: number,
    params: GetAgentParams | undefined,
    storedDetails: DesktopAgentDetails | undefined,
): Promise<DesktopAgent> {
    switch (discovered.kind) {
        case 'preload':
            connectionLog(`Desktop Agent Preload found`, LogLevel.INFO);
            persistDirectAgentDetails(discovered.agent, WebDesktopAgentType.Preload, identityUrl);
            return discovered.agent;

        case 'handshake':
            return createProxyAgent(
                helloMessage.meta.connectionAttemptUuid,
                { messagePort: discovered.messagePort, agentType },
                identityUrl,
                params,
                storedDetails,
            );

        case 'loadUrl': {
            connectionLog(`WCP2LoadUrl received, loading agent URL into hidden iframe`, LogLevel.INFO);
            const connection = await connectToAgentUrl(helloMessage, discovered.iframeUrl, timeoutMs);

            return createProxyAgent(
                helloMessage.meta.connectionAttemptUuid,
                // a connection made via a failover window keeps the Failover agentType
                agentType === WebDesktopAgentType.Failover ? { ...connection, agentType } : connection,
                identityUrl,
                params,
                storedDetails,
            );
        }
    }
}

function createHelloMessage(
    identityUrl: string,
    params: GetAgentParams | undefined,
): BrowserTypes.WebConnectionProtocol1Hello {
    return generateHelloMessage(identityUrl, {
        channelSelector: params?.channelSelector,
        intentResolver: params?.intentResolver,
    });
}

/**
 * WCP step 1.2: attempts to discover a Desktop Agent Preload interface and/or a Desktop Agent Proxy
 * interface (by sending a WCP1Hello to each candidate window) within a single timeout.
 *
 * As soon as an interface is discovered or the first correct response (a WCP3Handshake with a MessagePort,
 * or a WCP2LoadUrl, quoting the hello's connectionAttemptUuid) is received from any candidate, the timeout
 * is stopped and all listeners are removed so that later responses from other candidates are ignored.
 * Resolves to undefined if nothing is discovered before the timeout expires.
 */
function discoverInterface(
    helloMessage: BrowserTypes.WebConnectionProtocol1Hello,
    timeoutMs: number,
    options: DiscoveryOptions,
): Promise<DiscoveryResult | undefined> {
    return new Promise<DiscoveryResult | undefined>((resolve, reject) => {
        const cleanUpActions: (() => void)[] = [];
        let settled = false;

        const settle = (action: () => void): void => {
            if (settled) {
                return;
            }
            settled = true;
            cleanUpActions.forEach(cleanUpAction => cleanUpAction());
            action();
        };

        const timeout = setTimeout(() => {
            connectionLog(`no Desktop Agent discovered within ${timeoutMs}ms`, LogLevel.INFO);
            settle(() => resolve(undefined));
        }, timeoutMs) as any; // Typed as any as Typescript gets confused between nodejs types and browser types
        cleanUpActions.push(() => clearTimeout(timeout));

        if (options.preload) {
            const existingAgent = window.fdc3;
            if (existingAgent != null) {
                settle(() => resolve({ kind: 'preload', agent: existingAgent }));
                return;
            }

            const onFdc3Ready = (): void => {
                const readyAgent = window.fdc3;
                if (readyAgent != null) {
                    settle(() => resolve({ kind: 'preload', agent: readyAgent }));
                } else {
                    connectionLog(`reject as window.fdc3 is null when fdc3 ready fired`, LogLevel.ERROR);
                    settle(() => reject(AgentError.AgentNotFound));
                }
            };
            window.addEventListener(FDC3_READY_EVENT, onFdc3Ready);
            cleanUpActions.push(() => window.removeEventListener(FDC3_READY_EVENT, onFdc3Ready));
        }

        if (options.candidates.length > 0) {
            connectionLog(`${options.candidates.length} candidates found`, LogLevel.DEBUG, options.candidates);

            const onMessage = (event: MessageEvent): void => {
                if (event.data?.meta?.connectionAttemptUuid !== helloMessage.meta.connectionAttemptUuid) {
                    return;
                }
                if (options.expectedSource != null && event.source != null && event.source !== options.expectedSource) {
                    return;
                }

                const messagePort = event.ports?.[0];

                if (isWCPHandshake(event.data) && messagePort != null) {
                    connectionLog(`handshake response received`, LogLevel.INFO);
                    settle(() => resolve({ kind: 'handshake', messagePort }));
                } else if (isWCPLoadUrl(event.data)) {
                    connectionLog(`load url response received`, LogLevel.INFO);
                    settle(() => resolve({ kind: 'loadUrl', iframeUrl: event.data.payload.iframeUrl }));
                }
            };

            // add the listener before posting so that synchronous responses are not missed
            window.addEventListener('message', onMessage);
            cleanUpActions.push(() => window.removeEventListener('message', onMessage));

            options.candidates.forEach(candidate => candidate.postMessage(helloMessage, { targetOrigin: '*' }));
        }
    });
}

/**
 * Loads an agent URL into a hidden iframe and completes the WCP handshake against it (WCP step 1.2,
 * sub-step 4). Once the iframe has loaded a new timeout is used to limit the wait for a WCP3Handshake;
 * if it expires, or the iframe fails to load, the promise rejects with AgentError.ErrorOnConnect.
 */
async function connectToAgentUrl(
    helloMessage: BrowserTypes.WebConnectionProtocol1Hello,
    agentUrl: string,
    timeoutMs: number,
): Promise<ProxyConnection> {
    const iframeWindow = await loadHiddenIframe(agentUrl);

    const response = await discoverInterface(helloMessage, timeoutMs, {
        preload: false,
        candidates: [iframeWindow],
        expectedSource: iframeWindow,
    });

    // Only a WCP3Handshake is valid here - a hidden agent iframe must not send another WCP2LoadUrl.
    if (response?.kind !== 'handshake') {
        connectionLog(`no WCP3Handshake received from hidden iframe`, LogLevel.ERROR, { agentUrl, response });
        throw AgentError.ErrorOnConnect;
    }

    return { messagePort: response.messagePort, agentType: WebDesktopAgentType.ProxyUrl, agentUrl };
}

/**
 * Creates a hidden iframe pointing at the supplied URL, resolving with its contentWindow once loaded.
 * Rejects with AgentError.ErrorOnConnect if the iframe fails to provide a contentWindow.
 */
function loadHiddenIframe(url: string): Promise<WindowProxy> {
    return new Promise<WindowProxy>((resolve, reject) => {
        const iframe = document.createElement('iframe');
        iframe.onload = () => {
            if (iframe.contentWindow != null) {
                resolve(iframe.contentWindow);
            } else {
                reject(AgentError.ErrorOnConnect);
            }
        };
        iframe.onerror = () => reject(AgentError.ErrorOnConnect);
        iframe.src = url;
        iframe.style.width = '0';
        iframe.style.height = '0';
        iframe.style.visibility = 'hidden';
        iframe.ariaHidden = 'true';
        document.body.appendChild(iframe);
    });
}

/**
 * Runs the application supplied failover function (per WCP step 1.2, sub-step 6).
 * The function may resolve to a DesktopAgent (returned directly) or a WindowProxy (against which the
 * WCP handshake is restarted). Any other result rejects with AgentError.InvalidFailover.
 */
async function runFailover(
    identityUrl: string,
    timeoutMs: number,
    params: GetAgentParams,
    storedDetails: DesktopAgentDetails | undefined,
): Promise<DesktopAgent> {
    if (typeof params.failover !== 'function') {
        connectionLog(`failover is not a function`, LogLevel.ERROR, params.failover);
        return Promise.reject(AgentError.InvalidFailover);
    }

    proxyLog(`calling failover function`, LogLevel.INFO);
    const failoverResult: unknown = await params.failover(params);

    // Checked before isDesktopAgent: reading arbitrary properties of a cross-origin WindowProxy throws
    if (isWindowProxy(failoverResult)) {
        proxyLog(`failover function returned a window, restarting WCP handshake against it`, LogLevel.INFO);

        const helloMessage = createHelloMessage(identityUrl, params);
        const discovered = await discoverInterface(helloMessage, timeoutMs, {
            preload: false,
            candidates: [failoverResult],
            expectedSource: failoverResult,
        });

        if (discovered == null) {
            connectionLog(`window returned by failover did not respond to WCP1Hello`, LogLevel.ERROR);
            return Promise.reject(AgentError.ErrorOnConnect);
        }

        return connectToDiscoveredInterface(
            discovered,
            helloMessage,
            WebDesktopAgentType.Failover,
            identityUrl,
            timeoutMs,
            params,
            storedDetails,
        );
    }

    if (isDesktopAgent(failoverResult)) {
        proxyLog(`Failover function created agent`, LogLevel.INFO);
        persistDirectAgentDetails(failoverResult, WebDesktopAgentType.Failover, identityUrl);
        return failoverResult;
    }

    proxyLog(`failover function returned an unsupported result type`, LogLevel.ERROR, failoverResult);
    return Promise.reject(AgentError.InvalidFailover);
}

/**
 * Type guard for a WindowProxy (e.g. from window.open() or an iframe's contentWindow).
 * `instanceof Window` cannot be used as it is false for cross-origin windows (their prototype is not
 * exposed). `window` and `postMessage` are among the few properties readable on a cross-origin
 * WindowProxy, and `window` always refers back to the WindowProxy itself.
 */
function isWindowProxy(value: unknown): value is Window {
    try {
        return (
            value != null &&
            typeof value === 'object' &&
            (value as Window).window === value &&
            typeof (value as Window).postMessage === 'function'
        );
    } catch {
        return false;
    }
}

/**
 * Type guard for a DesktopAgent implementation returned by a failover function.
 */
function isDesktopAgent(value: unknown): value is DesktopAgent {
    try {
        return (
            value != null &&
            typeof value === 'object' &&
            typeof (value as DesktopAgent).getInfo === 'function' &&
            typeof (value as DesktopAgent).broadcast === 'function'
        );
    } catch {
        return false;
    }
}

/**
 * WCP step 3: persists DesktopAgentDetails for a DesktopAgent that was returned directly (a Desktop Agent
 * Preload or an agent returned by a failover function). These agents do not perform WCP identity validation
 * and so never issue an instanceUuid; the appId and instanceId are read from the agent's ImplementationMetadata
 * and, as in the FDC3 reference implementation, the instanceId is repeated in place of the instanceUuid.
 * This is best-effort and does not delay resolution of getAgent().
 */
function persistDirectAgentDetails(agent: DesktopAgent, agentType: WebDesktopAgentType, identityUrl: string): void {
    Promise.resolve()
        .then(() => agent.getInfo())
        .then(implementationMetadata => {
            const appMetadata = implementationMetadata?.appMetadata;

            if (appMetadata?.appId == null) {
                return;
            }

            const instanceId = appMetadata.instanceId ?? 'unknown';

            setDesktopAgentDetails({
                agentType,
                identityUrl,
                actualUrl: window.location.href,
                appId: appMetadata.appId,
                instanceId,
                instanceUuid: instanceId,
            });
        })
        .catch(error => connectionLog(`unable to persist DesktopAgentDetails`, LogLevel.WARN, error));
}

/**
 * Sets up communication with root DesktopAgent by validating identity and creating a new ProxyDesktopAgent
 */
async function createProxyAgent(
    connectionAttemptUuid: string,
    connection: ProxyConnection,
    identityUrl: string,
    params?: GetAgentParams,
    storedDetails?: DesktopAgentDetails,
): Promise<DesktopAgent> {
    connectionLog(`createProxyAgent called`, LogLevel.DEBUG, { connectionAttemptUuid, identityUrl });
    const messagingProvider = new DefaultProxyMessagingProvider(connection.messagePort);
    const appValidationResponse = await performAppValidation(
        messagingProvider,
        connectionAttemptUuid,
        identityUrl,
        storedDetails,
    );

    const proxyAgent = new DesktopAgentFactory().createProxy({
        dontSetWindowFdc3: params?.dontSetWindowFdc3,
        appIdentifier: {
            appId: appValidationResponse.payload.appId,
            instanceId: appValidationResponse.payload.instanceId,
        },
        messagingProviderFactory: () => Promise.resolve(messagingProvider),
        logLevels: params?.logLevels,
    });

    // WCP Step 3: persist connection details so a subsequent navigation/refresh can reconnect.
    setDesktopAgentDetails({
        agentType: connection.agentType,
        identityUrl,
        actualUrl: window.location.href,
        agentUrl: connection.agentUrl,
        appId: appValidationResponse.payload.appId,
        instanceId: appValidationResponse.payload.instanceId,
        instanceUuid: appValidationResponse.payload.instanceUuid,
    });

    connectionLog(`proxy agent created`, LogLevel.DEBUG, proxyAgent);

    return proxyAgent;
}

/**
 * Sends a WebConnectionProtocol4ValidateAppIdentity to root agent and waits for the response.
 * Resolves with the success response, or rejects with AgentError.AccessDenied if the Desktop Agent
 * rejects the app's identity (WCP5ValidateAppIdentityFailedResponse).
 */
function performAppValidation(
    messagingProvider: IProxyMessagingProvider,
    connectionAttemptUuid: string,
    identityUrl?: string,
    storedDetails?: DesktopAgentDetails,
): Promise<BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse> {
    connectionLog(`performAppValidation called`, LogLevel.DEBUG, { connectionAttemptUuid, identityUrl });
    const validateIdentityMessage = generateValidateIdentityMessage(
        connectionAttemptUuid,
        identityUrl,
        storedDetails?.instanceId,
        storedDetails?.instanceUuid,
    );

    const responsePromise = new Promise<BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse>(
        (resolve, reject) => {
            messagingProvider.addResponseHandler(message => {
                const payload = message.payload;

                if (
                    isWCPSuccessResponse(payload) &&
                    payload.meta.connectionAttemptUuid === validateIdentityMessage.meta.connectionAttemptUuid
                ) {
                    connectionLog(`app validation response received`, LogLevel.DEBUG, payload);
                    resolve(payload);
                } else if (
                    isWCPFailedResponse(payload) &&
                    payload.meta.connectionAttemptUuid === validateIdentityMessage.meta.connectionAttemptUuid
                ) {
                    connectionLog(`app validation failed`, LogLevel.ERROR, payload);
                    reject(AgentError.AccessDenied);
                }
            });
        },
    );

    messagingProvider.sendMessage({
        payload: validateIdentityMessage,
    });

    return responsePromise;
}

/**
 * used for testing so that we can run getAgent() more than once
 * this is an internal function and is deliberately not exported in the barrel
 */
export function resetCachedPromise(): void {
    agentPromise = undefined;
}
