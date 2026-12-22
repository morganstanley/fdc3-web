/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import { BrowserTypes } from '@finos/fdc3';
import {
    IMocked,
    Mock,
    proxyModule,
    registerMock,
    setupFunction,
    setupProperty,
} from '@morgan-stanley/ts-mocking-bird';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppDirectoryApplication } from '../app-directory.contracts.js';
import { AppDirectory } from '../app-directory/index.js';
import { FDC3_PROVIDER, FDC3_VERSION } from '../constants.js';
import {
    FullyQualifiedAppIdentifier,
    IncomingMessageCallback,
    IProxyIncomingMessageEnvelope,
    IRootMessagingProvider,
    NewInstanceStrategyParams,
    RequestMessage,
} from '../contracts.js';
import * as helpersImport from '../helpers/index.js';
import { RootMessagePublisher } from './root-message-publisher.js';

vi.mock('../helpers/index.js', async () => {
    const actual = await vi.importActual('../helpers/index.js');
    return proxyModule(actual);
});

const mockedDate = new Date(2024, 1, 0, 0, 0, 0);
const mockedRootGeneratedUuid = `mocked-root-generated-Uuid`;
const rootAppIdentity: FullyQualifiedAppIdentifier = { appId: 'root-app-id', instanceId: mockedRootGeneratedUuid };
const sourceAppId = `source-app-id`;

describe('RootMessagePublisher', () => {
    let mockRootMessagingProvider: IMocked<
        IRootMessagingProvider<
            | RequestMessage
            | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
            | BrowserTypes.WebConnectionProtocol6Goodbye
        >
    >;
    let mockDirectory: IMocked<AppDirectory>;
    let mockedHelpers: IMocked<typeof helpersImport>;
    let mockRequestHandler: IMocked<{
        handler: (
            message: RequestMessage | BrowserTypes.WebConnectionProtocol6Goodbye,
            source: FullyQualifiedAppIdentifier,
        ) => void;
    }>;
    let generateUuidResult: string;

    beforeEach(() => {
        generateUuidResult = mockedRootGeneratedUuid;
        mockRootMessagingProvider = Mock.create<
            IRootMessagingProvider<
                | RequestMessage
                | BrowserTypes.WebConnectionProtocol4ValidateAppIdentity
                | BrowserTypes.WebConnectionProtocol6Goodbye
            >
        >().setup(setupFunction('subscribe'), setupFunction('publish'), setupFunction('closeChannel'));
        mockRequestHandler = Mock.create();
        mockRequestHandler.setupFunction('handler');

        mockDirectory = Mock.create<AppDirectory>().setup(
            setupFunction('removeDisconnectedApp'),
            setupProperty('rootAppIdentifier', rootAppIdentity),
        );

        mockedHelpers = Mock.create<typeof helpersImport>().setup(
            setupFunction('generateUUID', () => generateUuidResult),
            setupFunction('getTimestamp', () => mockedDate),
        );

        registerMock(helpersImport, mockedHelpers.mock);
    });

    function createInstance(): RootMessagePublisher {
        return new RootMessagePublisher(mockRootMessagingProvider.mock, mockDirectory.mock);
    }

    it(`should create`, () => {
        const instance = createInstance();
        expect(instance).toBeDefined();
        expect(mockRootMessagingProvider.withFunction('subscribe')).wasCalledOnce();
    });

    describe('sendMessage', () => {
        const requestMessage: BrowserTypes.GetInfoRequest = {
            meta: {
                requestUuid: 'requestUuid',
                timestamp: mockedDate,
            },
            payload: {},
            type: 'getInfoRequest',
        };

        it('should call handleRequestMessage with the message payload and rootAppIdentifier', async () => {
            const instance = createInstance();
            instance.requestMessageHandler = mockRequestHandler.mock.handler;

            instance.sendMessage({ payload: requestMessage });

            expect(
                mockRequestHandler.withFunction('handler').withParametersEqualTo(requestMessage, rootAppIdentity),
            ).wasCalledOnce();
        });
    });

    describe('publishResponseMessage', () => {
        const responseMessage: BrowserTypes.RaiseIntentResponse = {
            meta: {
                requestUuid: 'requestUuid',
                responseUuid: 'responseUuid',
                timestamp: mockedDate,
            },
            payload: {},
            type: 'raiseIntentResponse',
        };

        it('should call proxyResponseHandlers with the response message if the source is the root agent', async () => {
            const callbackOne = Mock.create<ProxyCallback>().setup(setupFunction('callback'));
            const callbackTwo = Mock.create<ProxyCallback>().setup(setupFunction('callback'));
            const instance = createInstance();

            instance.addResponseHandler(callbackOne.mock.callback);
            instance.addResponseHandler(callbackTwo.mock.callback);

            instance.publishResponseMessage(responseMessage, rootAppIdentity);

            expect(
                callbackOne.withFunction('callback').withParametersEqualTo({ payload: responseMessage }),
            ).wasCalledOnce();
            expect(
                callbackTwo.withFunction('callback').withParametersEqualTo({ payload: responseMessage }),
            ).wasCalledOnce();
        });

        it('should publish the response message to the root messaging provider if the source is not the root agent', async () => {
            const instance = createInstance();

            const sourceAppOne: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceOne',
            };
            await registerNewProxy(sourceAppOne, 'channelOne');
            instance.publishResponseMessage(responseMessage, sourceAppOne);

            expect(
                mockRootMessagingProvider
                    .withFunction('publish')
                    .withParametersEqualTo({ payload: responseMessage, channelIds: ['channelOne'] }),
            ).wasCalledOnce();

            const sourceAppTwo: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceTwo',
            };
            await registerNewProxy(sourceAppTwo, 'channelTwo');

            mockRootMessagingProvider.setupFunction('publish'); // reset counts

            instance.publishResponseMessage(responseMessage, sourceAppTwo);

            expect(
                mockRootMessagingProvider
                    .withFunction('publish')
                    .withParametersEqualTo({ payload: responseMessage, channelIds: ['channelTwo'] }),
            ).wasCalledOnce();
            expect(
                mockRootMessagingProvider
                    .withFunction('publish')
                    .withParametersEqualTo({ payload: responseMessage, channelIds: ['channelOne'] }),
            ).wasNotCalled();
        });

        it('should log an error if channelId cannot be resolved for unknown source app', async () => {
            const instance = createInstance();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

            const sourceAppOne: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'unknown-instance-id',
            };
            instance.publishResponseMessage(responseMessage, sourceAppOne);

            expect(consoleError).toHaveBeenCalledWith(
                `Could not resolve channelId for unknown source app: ${sourceAppId} (unknown-instance-id)`,
            );
        });
    });

    describe('onMessage', () => {
        it('should log an error when source cannot be resolved for an unknown channelId', async () => {
            createInstance();

            // Mock console.error
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

            // Create a request message
            const requestMessage: BrowserTypes.GetInfoRequest = {
                meta: {
                    requestUuid: 'requestUuid',
                    timestamp: mockedDate,
                },
                payload: {},
                type: 'getInfoRequest',
            };

            // Simulate receiving a message with an unknown channelId
            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: requestMessage,
                channelId: 'unknown-channel-id',
            });

            // The test passes if the error was logged
            expect(consoleError).toHaveBeenCalledWith(
                `Could not resolve source for unknown channelId: unknown-channel-id`,
            );

            // Clean up
            consoleError.mockRestore();
        });

        it('should remove the app from the directory if a goodbye message is received', async () => {
            const instance = createInstance();

            instance.requestMessageHandler = mockRequestHandler.mock.handler;

            const sourceApp: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceOne',
            };

            await registerNewProxy(sourceApp, 'channelOne');

            const requestMessage: BrowserTypes.WebConnectionProtocol6Goodbye = {
                meta: {
                    timestamp: mockedDate,
                },
                type: 'WCP6Goodbye',
            };

            // Simulate receiving a message with an unknown channelId
            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: requestMessage,
                channelId: 'channelOne',
            });

            expect(
                mockRequestHandler.withFunction('handler').withParametersEqualTo(requestMessage, sourceApp),
            ).wasCalledOnce();
        });

        it('should respond with a failed response when the identityUrl and actualUrl origins do not match', async () => {
            createInstance();
            mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(sourceAppId));
            mockDirectory.setupFunction('registerNewInstance', () =>
                Promise.reject('registerNewInstance should not be called'),
            );

            const validationMessage: BrowserTypes.WebConnectionProtocol4ValidateAppIdentity = {
                meta: { timestamp: mockedDate, connectionAttemptUuid: 'attempt-1' },
                payload: { identityUrl: 'https://my-app.com', actualUrl: 'https://evil.com' },
                type: 'WCP4ValidateAppIdentity',
            };

            const published = waitForMessage(
                message => message.payload.type === 'WCP5ValidateAppIdentityFailedResponse',
            );

            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: validationMessage,
                channelId: 'channelOne',
                origin: 'https://my-app.com',
            });

            await published;

            // The app should never be registered when its identity is rejected.
            expect(mockDirectory.withFunction('registerNewInstance')).wasNotCalled();
        });

        it('should respond with a failed response when the identityUrl is not known to the agent', async () => {
            createInstance();
            mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(undefined));
            mockDirectory.setupFunction('registerNewInstance', () =>
                Promise.reject('registerNewInstance should not be called'),
            );

            const validationMessage: BrowserTypes.WebConnectionProtocol4ValidateAppIdentity = {
                meta: { timestamp: mockedDate, connectionAttemptUuid: 'attempt-1' },
                payload: { identityUrl: 'https://unknown-app.com', actualUrl: 'https://unknown-app.com' },
                type: 'WCP4ValidateAppIdentity',
            };

            const published = waitForMessage(
                message => message.payload.type === 'WCP5ValidateAppIdentityFailedResponse',
            );

            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: validationMessage,
                channelId: 'channelOne',
                origin: 'https://unknown-app.com',
            });

            await published;

            expect(mockDirectory.withFunction('registerNewInstance')).wasNotCalled();
        });

        it('should reissue the same instanceId when the instanceUuid, appId, window and origin all match (reconnection)', async () => {
            const instance = createInstance();
            instance.requestMessageHandler = mockRequestHandler.mock.handler;

            const sourceApp: FullyQualifiedAppIdentifier = { appId: sourceAppId, instanceId: 'instanceOne' };
            const appWindow = Mock.create<Window>().mock;

            // First connection issues instanceId 'instanceOne' and an instanceUuid (also 'instanceOne' here).
            await registerNewProxy(sourceApp, 'channelOne', appWindow);

            const published = waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

            // Reconnect from the same window on a new channel, presenting the previously issued identity.
            sendValidationMessage(createReconnectMessage(sourceApp), 'channelTwo', appWindow);

            await published;

            // registerNewInstance must be asked to reuse the prior instanceId for the reconnection.
            expect(
                mockDirectory
                    .withFunction('registerNewInstance')
                    .withParametersEqualTo('https://my-app.com', sourceApp.instanceId),
            ).wasCalledOnce();
            // the channel from the previous connection is superseded and closed
            expect(
                mockRootMessagingProvider.withFunction('closeChannel').withParametersEqualTo('channelOne'),
            ).wasCalledOnce();
        });

        it('should assign a new identity when a known instanceUuid is presented from a different window', async () => {
            createInstance();

            const sourceApp: FullyQualifiedAppIdentifier = { appId: sourceAppId, instanceId: 'instanceOne' };

            await registerNewProxy(sourceApp, 'channelOne', Mock.create<Window>().mock);

            const published = waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

            // e.g. a window opened via window.open() or a same-origin iframe sharing cloned SessionStorage
            sendValidationMessage(createReconnectMessage(sourceApp), 'channelTwo', Mock.create<Window>().mock);

            await published;

            expect(
                mockDirectory
                    .withFunction('registerNewInstance')
                    .withParametersEqualTo('https://my-app.com', undefined),
            ).wasCalled(2);
            expect(mockRootMessagingProvider.withFunction('closeChannel')).wasNotCalled();
        });

        it('should assign a new identity when the window of the connection is not known', async () => {
            createInstance();

            const sourceApp: FullyQualifiedAppIdentifier = { appId: sourceAppId, instanceId: 'instanceOne' };

            await registerNewProxy(sourceApp, 'channelOne');

            const published = waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

            sendValidationMessage(createReconnectMessage(sourceApp), 'channelTwo');

            await published;

            expect(
                mockDirectory
                    .withFunction('registerNewInstance')
                    .withParametersEqualTo('https://my-app.com', undefined),
            ).wasCalled(2);
        });

        it('should respond with a failed response when the messaging provider does not supply the connection origin', async () => {
            createInstance();
            mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(sourceAppId));
            mockDirectory.setupFunction('registerNewInstance', () =>
                Promise.reject('registerNewInstance should not be called'),
            );
            const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

            const published = waitForMessage(
                message => message.payload.type === 'WCP5ValidateAppIdentityFailedResponse',
            );

            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: createValidationRequestMessage(),
                channelId: 'channelOne',
            });

            await published;

            expect(mockDirectory.withFunction('registerNewInstance')).wasNotCalled();
            consoleSpy.mockRestore();
        });

        it('should close the channel and ignore further messages after rejecting an app identity', async () => {
            const instance = createInstance();
            instance.requestMessageHandler = mockRequestHandler.mock.handler;
            const resolveAppId = vi.fn(() => Promise.resolve<string | undefined>(undefined));
            mockDirectory.setupFunction('resolveAppId', resolveAppId);

            const published = waitForMessage(
                message => message.payload.type === 'WCP5ValidateAppIdentityFailedResponse',
            );

            sendValidationMessage(createValidationRequestMessage(), 'channelOne');

            await published;

            expect(
                mockRootMessagingProvider.withFunction('closeChannel').withParametersEqualTo('channelOne'),
            ).wasCalledOnce();

            // a retry on the same port is not processed
            resolveAppId.mockImplementation(() => Promise.resolve(sourceAppId));
            sendValidationMessage(createValidationRequestMessage(), 'channelOne');
            await new Promise(resolve => setTimeout(resolve, 10));

            expect(resolveAppId).toHaveBeenCalledTimes(1);
            expect(mockRequestHandler.withFunction('handler')).wasNotCalled();
        });

        it('should ignore a repeated WCP4ValidateAppIdentity on an already validated channel', async () => {
            createInstance();

            const sourceApp: FullyQualifiedAppIdentifier = { appId: sourceAppId, instanceId: 'instanceOne' };

            await registerNewProxy(sourceApp, 'channelOne');

            sendValidationMessage(createValidationRequestMessage(), 'channelOne');
            await new Promise(resolve => setTimeout(resolve, 10));

            expect(mockDirectory.withFunction('registerNewInstance')).wasCalledOnce();
        });
    });

    describe('newInstanceHandler', () => {
        it('should notify newInstanceHandler with the window captured from the handshake once a new instance is registered', async () => {
            const instance = createInstance();

            const mockNewInstanceHandler = Mock.create<{
                handler: (params: NewInstanceStrategyParams) => void;
            }>().setup(setupFunction('handler'));

            instance.newInstanceHandler = mockNewInstanceHandler.mock.handler;

            const sourceApp: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceOne',
            };

            generateUuidResult = sourceApp.instanceId;
            mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(sourceApp.appId));
            mockDirectory.setupFunction('registerNewInstance', () => {
                return Promise.resolve({
                    application: Mock.create<AppDirectoryApplication>().setup(setupProperty('appId', sourceApp.appId))
                        .mock,
                    identifier: sourceApp,
                });
            });

            const mockAppWindow = Mock.create<Window>().mock;
            const validationMessage = createValidationRequestMessage();

            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: validationMessage,
                channelId: 'channelOne',
                window: mockAppWindow,
                origin: 'https://my-app.com',
            });

            await waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

            expect(
                mockNewInstanceHandler.withFunction('handler').withParametersEqualTo({
                    window: mockAppWindow,
                    fullyQualifiedAppIdentifier: sourceApp,
                }),
            ).wasCalledOnce();
        });

        it('should notify newInstanceHandler with an undefined window when none was captured', async () => {
            const instance = createInstance();

            const mockNewInstanceHandler = Mock.create<{
                handler: (params: NewInstanceStrategyParams) => void;
            }>().setup(setupFunction('handler'));

            instance.newInstanceHandler = mockNewInstanceHandler.mock.handler;

            const sourceApp: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceTwo',
            };

            generateUuidResult = sourceApp.instanceId;
            mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(sourceApp.appId));
            mockDirectory.setupFunction('registerNewInstance', () => {
                return Promise.resolve({
                    application: Mock.create<AppDirectoryApplication>().setup(setupProperty('appId', sourceApp.appId))
                        .mock,
                    identifier: sourceApp,
                });
            });

            const validationMessage = createValidationRequestMessage();

            mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
                payload: validationMessage,
                channelId: 'channelTwo',
                origin: 'https://my-app.com',
            });

            await waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

            expect(
                mockNewInstanceHandler.withFunction('handler').withParametersEqualTo({
                    window: undefined,
                    fullyQualifiedAppIdentifier: sourceApp,
                }),
            ).wasCalledOnce();
        });
    });

    describe('publishEvent', () => {
        const eventMessage: BrowserTypes.IntentEvent = {
            meta: {
                timestamp: mockedDate,
                eventUuid: 'event-uuid',
            },
            payload: {
                context: { type: 'sample.context' },
                intent: 'startCall',
                raiseIntentRequestUuid: 'raise-intent-request-uuid',
                metadata: { source: rootAppIdentity, timestamp: mockedDate, traceId: 'trace-id' },
            },
            type: 'intentEvent',
        };

        it('should call proxyResponseHandlers with the event message if the target is the root agent', async () => {
            const callbackOne = Mock.create<ProxyCallback>().setup(setupFunction('callback'));
            const callbackTwo = Mock.create<ProxyCallback>().setup(setupFunction('callback'));
            const instance = createInstance();

            instance.addResponseHandler(callbackOne.mock.callback);
            instance.addResponseHandler(callbackTwo.mock.callback);

            instance.publishEvent(eventMessage, [rootAppIdentity]);

            expect(
                callbackOne.withFunction('callback').withParametersEqualTo({ payload: eventMessage }),
            ).wasCalledOnce();
            expect(
                callbackTwo.withFunction('callback').withParametersEqualTo({ payload: eventMessage }),
            ).wasCalledOnce();
        });

        it('should publish the event message to the root messaging provider', async () => {
            const instance = createInstance();

            const sourceAppOne: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceOne',
            };
            await registerNewProxy(sourceAppOne, 'channelOne');

            instance.publishEvent(eventMessage, [sourceAppOne]);

            expect(
                mockRootMessagingProvider
                    .withFunction('publish')
                    .withParametersEqualTo({ payload: eventMessage, channelIds: ['channelOne'] }),
            ).wasCalledOnce();
        });

        it(`should send event to multiple sources`, async () => {
            const instance = createInstance();

            const sourceAppOne: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceOne',
            };
            await registerNewProxy(sourceAppOne, 'channelOne');

            const sourceAppTwo: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceTwo',
            };
            await registerNewProxy(sourceAppTwo, 'channelTwo');

            const sourceAppThree: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'instanceThree',
            };
            await registerNewProxy(sourceAppThree, 'channelThree');

            const unknownSourceApp: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'unknown-instance',
            };

            mockRootMessagingProvider.setupFunction('publish'); // reset counts

            instance.publishEvent(eventMessage, [sourceAppOne, sourceAppTwo, sourceAppThree, unknownSourceApp]);

            expect(
                mockRootMessagingProvider.withFunction('publish').withParametersEqualTo({
                    payload: eventMessage,
                    channelIds: ['channelOne', 'channelTwo', 'channelThree'],
                }),
            ).wasCalledOnce();
        });

        it('should log an error if channelId cannot be resolved for unknown source app', async () => {
            const instance = createInstance();
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

            const sourceAppOne: FullyQualifiedAppIdentifier = {
                appId: sourceAppId,
                instanceId: 'unknown-instance-id',
            };
            instance.publishEvent(eventMessage, [sourceAppOne]);

            expect(consoleError).toHaveBeenCalledWith(
                `Could not resolve channelId for unknown source app: ${sourceAppId} (unknown-instance-id)`,
            );
        });
    });

    async function registerNewProxy(
        sourceApp: FullyQualifiedAppIdentifier,
        channelId: string,
        window?: Window,
    ): Promise<void> {
        generateUuidResult = sourceApp.instanceId;
        mockDirectory.setupFunction('resolveAppId', () => Promise.resolve(sourceApp.appId));
        mockDirectory.setupFunction('registerNewInstance', () => {
            return Promise.resolve({
                application: Mock.create<AppDirectoryApplication>().setup(setupProperty('appId', sourceApp.appId)).mock,
                identifier: sourceApp,
            });
        });

        const validationMessage = createValidationRequestMessage();

        mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
            payload: validationMessage,
            channelId: channelId,
            origin: 'https://my-app.com',
            window,
        });

        await waitForMessage(message => message.payload.type === 'WCP5ValidateAppIdentityResponse');

        const expectedMessage: BrowserTypes.WebConnectionProtocol5ValidateAppIdentitySuccessResponse = {
            type: 'WCP5ValidateAppIdentityResponse',
            meta: {
                connectionAttemptUuid: validationMessage.meta.connectionAttemptUuid,
                timestamp: mockedDate,
            },
            payload: {
                appId: sourceApp.appId,
                instanceId: sourceApp.instanceId,
                instanceUuid: sourceApp.instanceId,
                implementationMetadata: {
                    fdc3Version: FDC3_VERSION,
                    provider: FDC3_PROVIDER,
                    optionalFeatures: {
                        UserChannelMembershipAPIs: true,
                        DesktopAgentBridging: false,
                    },
                    appMetadata: {
                        appId: sourceApp.appId,
                        instanceId: sourceApp.instanceId,
                        version: undefined,
                        title: undefined,
                        tooltip: undefined,
                        description: undefined,
                        icons: undefined,
                        screenshots: undefined,
                        instanceMetadata: undefined,
                    },
                },
            },
        };

        expect(
            mockRootMessagingProvider
                .withFunction('publish')
                .withParametersEqualTo({ payload: expectedMessage as any, channelIds: [channelId] }),
        ).wasCalledOnce();
    }

    function waitForMessage(predicate: (value: any) => boolean): Promise<void> {
        return new Promise(resolve => {
            mockRootMessagingProvider.setupFunction('publish', message => {
                if (predicate(message)) {
                    resolve();
                }
            });
        });
    }

    function sendValidationMessage(
        payload: BrowserTypes.WebConnectionProtocol4ValidateAppIdentity,
        channelId: string,
        window?: Window,
    ): void {
        mockRootMessagingProvider.functionCallLookup.subscribe?.[0][0]({
            payload,
            channelId,
            origin: 'https://my-app.com',
            window,
        });
    }

    function createReconnectMessage(
        sourceApp: FullyQualifiedAppIdentifier,
    ): BrowserTypes.WebConnectionProtocol4ValidateAppIdentity {
        return {
            meta: { timestamp: mockedDate, connectionAttemptUuid: 'attempt-2' },
            payload: {
                identityUrl: 'https://my-app.com',
                actualUrl: 'https://my-app.com',
                instanceId: sourceApp.instanceId,
                instanceUuid: sourceApp.instanceId,
            },
            type: 'WCP4ValidateAppIdentity',
        };
    }

    function createValidationRequestMessage(): BrowserTypes.WebConnectionProtocol4ValidateAppIdentity {
        return {
            meta: {
                timestamp: mockedDate,
                connectionAttemptUuid: 'mock-connection-attempt-uuid',
            },
            payload: {
                actualUrl: 'https://my-app.com',
                identityUrl: 'https://my-app.com',
            },
            type: 'WCP4ValidateAppIdentity',
        };
    }
});

type ProxyCallback = {
    callback: IncomingMessageCallback<IProxyIncomingMessageEnvelope>;
};
