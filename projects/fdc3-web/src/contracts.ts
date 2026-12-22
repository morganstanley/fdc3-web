/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import type {
    AppIdentifier,
    AppIntent,
    AppMetadata,
    BrowserTypes,
    Context,
    ContextMetadata,
    DesktopAgent,
    DesktopAgent as FinosDesktopAgent,
    FDC3Event,
    FDC3EventTypes,
    GetAgentLogLevels,
    Intent,
    PrivateChannelEvent,
} from '@finos/fdc3';
import { AppDirectoryApplication, IMSHostManifest, LocalAppDirectory } from './app-directory.contracts.js';
import { UpdateInstanceMetadataRequest, UpdateInstanceMetadataResponse } from './contracts.internal.js';

export type RequestMessage =
    | BrowserTypes.AddContextListenerRequest
    | BrowserTypes.AddIntentListenerRequest
    | BrowserTypes.BroadcastRequest
    | BrowserTypes.CreatePrivateChannelRequest
    | BrowserTypes.FindInstancesRequest
    | BrowserTypes.FindIntentRequest
    | BrowserTypes.FindIntentsByContextRequest
    | BrowserTypes.GetAppMetadataRequest
    | BrowserTypes.GetCurrentChannelRequest
    | BrowserTypes.GetInfoRequest
    | BrowserTypes.GetOrCreateChannelRequest
    | BrowserTypes.GetUserChannelsRequest
    | BrowserTypes.JoinUserChannelRequest
    | BrowserTypes.LeaveCurrentChannelRequest
    | BrowserTypes.OpenRequest
    | BrowserTypes.RaiseIntentRequest
    | BrowserTypes.RaiseIntentForContextRequest
    | BrowserTypes.GetCurrentContextRequest
    | BrowserTypes.ContextListenerUnsubscribeRequest
    | BrowserTypes.IntentListenerUnsubscribeRequest
    | BrowserTypes.PrivateChannelDisconnectRequest
    | BrowserTypes.AddEventListenerRequest
    | BrowserTypes.EventListenerUnsubscribeRequest
    | BrowserTypes.HeartbeatAcknowledgementRequest
    | BrowserTypes.IntentResultRequest
    | BrowserTypes.PrivateChannelUnsubscribeEventListenerRequest
    | BrowserTypes.PrivateChannelAddEventListenerRequest
    | BrowserTypes.ClearContextRequest
    | BrowserTypes.CloseRequest
    | UpdateInstanceMetadataRequest;

export type ResponseMessage =
    | BrowserTypes.AddContextListenerResponse
    | BrowserTypes.AddIntentListenerResponse
    | BrowserTypes.BroadcastResponse
    | BrowserTypes.CreatePrivateChannelResponse
    | BrowserTypes.FindInstancesResponse
    | BrowserTypes.FindIntentResponse
    | BrowserTypes.GetAppMetadataResponse
    | BrowserTypes.GetCurrentChannelResponse
    | BrowserTypes.GetInfoResponse
    | BrowserTypes.GetOrCreateChannelResponse
    | BrowserTypes.GetUserChannelsResponse
    | BrowserTypes.JoinUserChannelResponse
    | BrowserTypes.LeaveCurrentChannelResponse
    | BrowserTypes.OpenResponse
    | BrowserTypes.RaiseIntentResponse
    | BrowserTypes.RaiseIntentForContextResponse
    | BrowserTypes.RaiseIntentResultResponse
    | BrowserTypes.ContextListenerUnsubscribeResponse
    | BrowserTypes.IntentListenerUnsubscribeResponse
    | BrowserTypes.ContextListenerUnsubscribeResponse
    | BrowserTypes.IntentListenerUnsubscribeResponse
    | BrowserTypes.GetCurrentContextResponse
    | BrowserTypes.FindIntentsByContextResponse
    | BrowserTypes.EventListenerUnsubscribeResponse
    | BrowserTypes.IntentResultResponse
    | BrowserTypes.AddEventListenerResponse
    | BrowserTypes.PrivateChannelUnsubscribeEventListenerResponse
    | BrowserTypes.PrivateChannelAddEventListenerResponse
    | BrowserTypes.PrivateChannelDisconnectResponse
    | BrowserTypes.ClearContextResponse
    | BrowserTypes.CloseResponse
    | UpdateInstanceMetadataResponse;

export type EventMessage =
    | BrowserTypes.ContextClearedEvent
    | BrowserTypes.PrivateChannelOnAddContextListenerEvent
    | BrowserTypes.PrivateChannelOnUnsubscribeEvent
    | BrowserTypes.PrivateChannelOnDisconnectEvent
    | BrowserTypes.BroadcastEvent
    | BrowserTypes.IntentEvent
    | BrowserTypes.ChannelChangedEvent
    | BrowserTypes.HeartbeatEvent
    | FDC3Event
    | PrivateChannelEvent;

export type HandshakeMessage =
    | BrowserTypes.WebConnectionProtocol1Hello
    | BrowserTypes.WebConnectionProtocol2LoadURL
    | BrowserTypes.WebConnectionProtocol3Handshake
    | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
    | BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse
    | BrowserTypes.WebConnectionProtocol5ValidateAppIdentityFailedResponse;

export type UIProviderFactory = (agent: Promise<FinosDesktopAgent>) => Promise<IUIProvider>;
export type AppResolverFactory = (agent: Promise<FinosDesktopAgent>) => Promise<IAppResolver>;
export type MessagingProviderFactory<T extends IProxyMessagingProvider | IRootMessagingProvider> = () => Promise<T>;

export type Message = RequestMessage | ResponseMessage | EventMessage | HandshakeMessage;

/**
 * A Response or Event message sent from the root app usually in response to a request message received from a proxy agent
 */
export type IRootOutgoingMessageEnvelope = {
    channelIds: [string, ...string[]];
    payload:
        | ResponseMessage
        | EventMessage
        | BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse
        | BrowserTypes.WebConnectionProtocol5ValidateAppIdentityFailedResponse;
};

/**
 * An incoming message to the root agent from a proxy
 */
export interface IRootIncomingMessageEnvelope<
    T extends
        | RequestMessage
        | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
        | BrowserTypes.WebConnectionProtocol6Goodbye = RequestMessage,
> {
    payload: T;
    /**
     * Indicates which channel (which maps to a given proxy agent) the message was received from
     */
    channelId: string;
    /**
     * The window of the app instance the message was received from, if known (e.g. captured from the
     * WCP1Hello handshake). Used to notify INewInstanceStrategy once an instanceId has been assigned.
     */
    window?: Window;
    /**
     * The origin of the window/frame that initiated this connection (captured from the WCP1Hello
     * MessageEvent). Used to validate app identity. May be undefined for messaging providers that
     * cannot determine the origin (e.g. loopback from the root agent itself).
     */
    origin?: string;
}

/**
 * A Request message sent from a proxy agent. No target information is required as all request messages go to the root
 */
export type IProxyOutgoingMessageEnvelope = {
    payload:
        | RequestMessage
        | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
        | BrowserTypes.WebConnectionProtocol6Goodbye;
};

/**
 * A response, event or identity validation response received by a proxy agent from the root
 */
export type IProxyIncomingMessageEnvelope = {
    payload:
        | ResponseMessage
        | EventMessage
        | BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse
        | BrowserTypes.WebConnectionProtocol5ValidateAppIdentityFailedResponse;
};

/**
 * A callback function for passing incoming messages to a registered subscriber
 */
export type IncomingMessageCallback<T extends IProxyIncomingMessageEnvelope | IRootIncomingMessageEnvelope<any>> = (
    message: T,
) => void;

/**
 * Allows root agent to publish messages to and receive messages from proxy agents
 */
export interface IRootMessagingProvider<
    T extends
        | RequestMessage
        | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
        | BrowserTypes.WebConnectionProtocol6Goodbye = RequestMessage,
> {
    /**
     * Publishes a message to one or more target proxy agents
     * @param message
     */
    publish(message: IRootOutgoingMessageEnvelope): void;
    subscribe(callback: IncomingMessageCallback<IRootIncomingMessageEnvelope<T>>): void;
    /**
     * Closes the channel (MessageChannel) to a proxy agent and stops delivering its messages.
     * Called after an app's identity is rejected (the Browser-Resident Desktop Agent spec requires the
     * MessageChannel to be closed) and when a reconnecting window's previous channel is superseded.
     * Optional so that existing custom messaging providers continue to work.
     */
    closeChannel?(channelId: string): void;
}

/**
 * Allows proxy agents to receive messages from the root
 */
export interface IProxyMessagingProvider {
    /**
     * sends a request message to the root agent
     */
    sendMessage(message: IProxyOutgoingMessageEnvelope): void;
    addResponseHandler(callback: IncomingMessageCallback<IProxyIncomingMessageEnvelope>): void;
}

/**
 * Extends the FDC3 DesktopAgent interface with features planned for the next version of FDC3.
 */
export interface DesktopAgentNext extends FinosDesktopAgent {
    /**
     * Updates the instance metadata for the calling app instance.
     * Instance metadata can be used to disambiguate instances of the same app,
     * such as displaying a window title or other identifying information in resolver UIs.
     * @param instanceMetadata key-value pairs of metadata to set for this instance
     */
    updateInstanceMetadata(instanceMetadata: { [key: string]: any }): Promise<void>;

    /**
     * Returns AppMetadata for all available instances of the given app, including instanceMetadata when available.
     * Overrides the base DesktopAgent.findInstances to return enriched metadata.
     */
    findInstances(app: AppIdentifier): Promise<AppMetadata[]>;
}

export type AppIdentifierListenerPair = {
    appIdentifier: FullyQualifiedAppIdentifier;
    listenerUUID: string;
};

//uses 'allEvents' constant instead of null to signify app is listening to all events as null cannot be used as an index
export type EventListenerKey = FDC3EventTypes | 'allEvents';
export type EventListenerLookup = Partial<
    Record<EventListenerKey, (AppIdentifierListenerPair & { channelId: string | null })[]>
>;

export type UnqualifiedAppIdentifier = Omit<AppIdentifier, 'instanceId'>;
export type FullyQualifiedAppIdentifier = Required<Pick<AppIdentifier, 'appId' | 'instanceId'>>;

//fullyQualifiedAppId is globally unique: appId@hostname
export type FullyQualifiedAppId = `${string}@${string}`;

export type AppHostManifestLookup = Partial<Record<string, IMSHostManifest>>;

export type ResolveForIntentPayload = {
    context: Context;
    /**
     * Optional app identifier used to filter the resolved apps. The appId may be either fully
     * qualified (appId@hostname) or unqualified (appId only); the resolver normalizes both forms
     * before matching against the app directory entries. An instanceId targets a specific running instance
     * unless newInstance is true.
     */
    appIdentifier?: AppIdentifier;
    /** True selects a new instance; false permits only a running instance. Omitted uses default resolution. */
    newInstance?: boolean;
    intent: Intent;
    // used to indicate if an app is a singleton app
    appManifests: AppHostManifestLookup;
    /**
     * Optional app intent data which contains a list of apps and app instances. If this is not passed the resolver should lookup the list of apps and app instances using desktopAgent.findIntent()
     */
    appIntent?: AppIntent;
};

export type ResolveForContextPayload = {
    context: Context;
    /**
     * Optional app identifier used to filter the resolved apps. The appId may be either fully
     * qualified (appId@hostname) or unqualified (appId only); the resolver normalizes both forms
     * before matching against the app directory entries. An instanceId targets a specific running instance
     * unless newInstance is true.
     */
    appIdentifier?: AppIdentifier;
    /** True selects a new instance; false permits only a running instance. Omitted uses default resolution. */
    newInstance?: boolean;
    // used to indicate if an app is a singleton app
    appManifests: AppHostManifestLookup;
    /**
     * Optional list of app intents for this context that each contain a list of apps and app instances. If this is not passed the resolver should lookup the list of apps and app instances using desktopAgent.findIntentsByContext()
     */
    appIntents?: AppIntent[];
};

export type ResolveForIntentResponse = {
    app: AppIdentifier;
};

export type ResolveForContextResponse = {
    intent: Intent;
    app: AppIdentifier;
};

/**
 * Provides a mechanism for resolving an app from an unqualified identifier, an intent, a context or a combination.
 *
 * Resolvers are responsible for selecting an app or an existing instance of an app.
 * They must honor newInstance: true permits only launching, false permits only running instances,
 * and undefined uses default selection. Reject with ResolveError.TargetInstanceUnavailable when
 * false is requested and no suitable running instance exists.
 * They may return:
 * - A FullyQualifiedAppIdentifier (with instanceId) if an existing instance was selected
 * - An AppIdentifier (without instanceId) if a new instance of an app should be opened
 *
 */
export interface IAppResolver {
    /**
     * Resolves an app in response to a raiseIntent() function call
     */
    resolveAppForIntent(payload: ResolveForIntentPayload): Promise<AppIdentifier>;
    /**
     * resolves an app in response to a raiseIntentForContext() function call
     */
    resolveAppForContext(payload: ResolveForContextPayload): Promise<ResolveForContextResponse>;
}

/**
 * Allows a desktop agent to launch an app resolution UI that allows the user to pick which app instance should be used to handle whatever intent has been raised
 */
export interface IUIProvider extends IAppResolver {}

export type BackoffRetryParams = {
    /**
     * The maximum number of attempts to fetch an app directory. This includes the first attempt.
     */
    maxAttempts?: number;
    /**
     * The initial delay in milliseconds before the first retry attempt. This will increase exponentially with each attempt
     */
    baseDelay?: number;
};

export type RootDesktopAgentFactoryParams = {
    /**
     * Either a fully qualified appId (appId@hostname) or an unqualified appId (appId only). If an unqualified appId is provided the hostname of the current window will be used to create a fully qualified appId
     */
    rootAppId: string;
    messagingProviderFactory?: MessagingProviderFactory<IRootMessagingProvider>;
    uiProvider?: UIProviderFactory;
    appDirectoryEntries?: (string | LocalAppDirectory)[];
    applicationStrategies?: DesktopAgentStrategies[];
    identityUrl?: string;
    /**
     * retry parameters for the root agent to retry loading the app directory urls
     */
    backoffRetry?: BackoffRetryParams;
    logLevels?: GetAgentLogLevels;
    /**
     * Optional app directory entry for the root application. When provided this will be used when the root app is added to the application directory, allowing consumers to specify intents the root agent listens for via the interop property.
     * The appId field is omitted as it is derived from rootAppId.
     */
    appDirectoryEntry?: Omit<AppDirectoryApplication, 'appId'>;
};

export type ProxyDesktopAgentFactoryParams = {
    /** Leave window.fdc3 unset and suppress fdc3Ready when true. */
    dontSetWindowFdc3?: boolean;
    appIdentifier: FullyQualifiedAppIdentifier;
    messagingProviderFactory: MessagingProviderFactory<IProxyMessagingProvider>;
    logLevels?: GetAgentLogLevels;
};

export type ApplicationStrategyParams = {
    appDirectoryRecord: Omit<AppDirectoryApplication, 'hostManifests'>;
    agent: DesktopAgent;
    /**
     * manifest from the app directory record identified by the strategy's manifestKey
     */
    manifest?: unknown;
    context?: Context;
    /**
     * Metadata identifying the app that initiated this request. For intent-triggered operations,
     * source is the app that raised the intent, including when the root agent launches on its behalf.
     * Available even when no context was supplied to open().
     */
    contextMetadata: ContextMetadata;
};

export type OpenApplicationStrategyResolverParams = ApplicationStrategyParams & {
    appReadyPromise: Promise<FullyQualifiedAppIdentifier>;
    /**
     * Resolves the appId that the desktop agent will assign to a connection that identifies itself with the given identity url
     * (for example the `payload.identityUrl` of a WCP hello), or undefined if it matches no directory entry.
     * Lets a strategy that opens a host page wait for the hello of the app inside that page, rather than the host page's own.
     */
    resolveAppIdFromIdentityUrl: (identityUrl: string) => Promise<FullyQualifiedAppId | undefined>;
};

export type DesktopAgentStrategies =
    IOpenApplicationStrategy | ISelectApplicationStrategy | INewInstanceStrategy | ICloseApplicationStrategy;

export type NewInstanceStrategyParams = {
    /**
     * The window of the newly registered application instance, if known. This is populated from the window
     * that completed the WCP1Hello/WCP4ValidateAppIdentity handshake, so it is available regardless of how the
     * window was created (e.g. via an IOpenApplicationStrategy, `window.open()`, or an iframe that registers itself).
     * It will be undefined if the app instance is not window-based (e.g. connects via a non-window transport).
     */
    window?: Window;
    fullyQualifiedAppIdentifier: FullyQualifiedAppIdentifier;
};

/**
 * Notified by the desktop agent whenever a new instanceId has been assigned to an application instance that has
 * completed its connection handshake. Unlike IOpenApplicationStrategy/ISelectApplicationStrategy, this is invoked
 * for every new instance regardless of how it was opened, so it can be used to track or manage windows that were
 * not opened via an IOpenApplicationStrategy.
 */
export interface INewInstanceStrategy {
    onNewInstance(params: NewInstanceStrategyParams): void;
}

/**
 * Replaces the default mechanism used to open new applications
 * This is triggered by agent.open(), agent.raiseIntent() and agent.raiseIntentForContext()
 */
export interface IOpenApplicationStrategy {
    /**
     * Used to identify the manifest key that is used to lookup the specific manifest from the appDirectory record's hostManifests
     * The manifest identified through this key will then be passed to the open() and canOpen() functions
     */
    manifestKey?: string;

    /**
     * if the strategy is able to open a given application returns true
     * If false is returned the strategy will not be used by the desktop agent and the next one will be tried
     */

    canOpen(params: ApplicationStrategyParams): Promise<boolean>;

    /**
     * Opens a new application instance and returns a promise that resolves to its connectionAttemptUuid
     * TODO: support multiple connection attempts for each window - use a callback to notify the caller of the connection attempt rather than returning a promise
     * @param params
     */
    open(params: OpenApplicationStrategyResolverParams): Promise<string>;
}

export type SelectApplicationStrategyParams = {
    appDirectoryRecord?: Omit<AppDirectoryApplication, 'hostManifests'>;
    agent: DesktopAgent;
    /**
     * manifest from the app directory record identified by the strategy's manifestKey
     */
    manifest?: unknown;
    context?: Context;
    /** Metadata identifying the app that raised the intent which triggered this selection. */
    contextMetadata: ContextMetadata;
    appIdentifier: FullyQualifiedAppIdentifier;
};

/**
 * allows an application that has already been opened to be selected or focussed
 * This might involve restoring a minimised window or bringing a window to the front so that it is visible to the user
 */
export interface ISelectApplicationStrategy {
    /**
     * Used to identify the manifest key that is used to lookup the specific manifest from the appDirectory record's hostManifests
     * The manifest identified through this key will then be passed to the selectApp() and canSelectApp() functions
     */
    manifestKey?: string;

    /**
     * Returns true if the strategy is able to select or focus the given application instance
     * If false is returned the strategy will not be used by the desktop agent and the next one will be tried
     */

    canSelectApp(params: SelectApplicationStrategyParams): Promise<boolean>;

    /**
     * Selects or focuses an existing application instance and returns a promise that resolves when the operation completes
     * @param params Identifies the application instance to select and provides its strategy parameters
     */
    selectApp(params: SelectApplicationStrategyParams): Promise<void>;
}

export type CloseApplicationStrategyParams = {
    agent: DesktopAgent;
    /**
     * The fully qualified identifier of the application instance that has requested to be closed.
     */
    appIdentifier: FullyQualifiedAppIdentifier;
    /**
     * The app directory record for the application, if one could be resolved. May be undefined for
     * apps that are not backed by an app directory entry.
     */
    appDirectoryRecord?: Omit<AppDirectoryApplication, 'hostManifests'>;
    /**
     * manifest from the app directory record identified by the strategy's manifestKey
     */
    manifest?: unknown;
};

/**
 * Allows a consumer to provide an implementation for closing applications that were opened by the
 * desktop agent, following the same pattern as {@link IOpenApplicationStrategy} and
 * {@link ISelectApplicationStrategy}.
 *
 * This is triggered by an app calling `agent.close()` to request that its own window or frame be
 * closed. A default implementation ({@link FallbackOpenStrategy}) is always provided that tracks
 * and closes windows opened by the agent itself; consumers that open apps in their own windows or
 * iframes (e.g. via a custom {@link IOpenApplicationStrategy}) should provide a matching
 * `ICloseApplicationStrategy`.
 */
export interface ICloseApplicationStrategy {
    /**
     * Used to identify the manifest key that is used to lookup the specific manifest from the
     * appDirectory record's hostManifests. The manifest identified through this key will then be
     * passed to the closeApp() and canCloseApp() functions
     */
    manifestKey?: string;

    /**
     * If the strategy is able to close the given application instance returns true.
     * If false is returned the strategy will not be used by the desktop agent and the next one will be tried.
     */
    canCloseApp(params: CloseApplicationStrategyParams): Promise<boolean>;

    /**
     * Closes the window or frame that hosts the given application instance.
     */
    closeApp(params: CloseApplicationStrategyParams): Promise<void>;
}
