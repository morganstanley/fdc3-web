/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import { type AppIdentifier, type AppIntent, type Contact, type Context, type Intent, ResolveError } from '@finos/fdc3';
import { IMocked, Mock, proxyModule, registerMock, setupFunction } from '@morgan-stanley/ts-mocking-bird';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AppDirectoryApplication,
    AppDirectoryApplicationType,
    LocalAppDirectory,
    WebAppDetails,
} from '../app-directory.contracts.js';
import {
    BackoffRetryParams,
    FullyQualifiedAppIdentifier,
    IAppResolver,
    ResolveForContextPayload,
    ResolveForIntentPayload,
} from '../contracts.js';
import * as helpersImport from '../helpers/index.js';
import { createWebAppDirectoryEntry } from '../helpers/index.js';
import { AppDirectory } from './directory.js';

vi.mock('../helpers/index.js', async () => {
    const actual = await vi.importActual('../helpers/index.js');
    return proxyModule(actual);
});

const mockedAppIdOne = `app-id-one@mock-app-directory`;
const mockedAppIdTwo = `app-id-two@mock-app-directory`;
const mockedAppIdThree = `app-id-three@mock-app-directory`;
const mockedAppIdFour = `app-id-four@mock-app-directory`;

const mockedAppDirectoryUrl = `https://mock-app-directory`;
const mockedAlternateAppDirectoryUrl = `https://mock-alternate-directory`;

const appOneAlternateUrl = 'https://mock-alternate-url-one';
const appTwoAlternateUrl = 'https://mock-alternate-url-two';
const appThreeAlternateUrl = 'https://mock-alternate-url-three';

const mockedApplicationType: AppDirectoryApplicationType = 'web';
const mockedApplicationOne: AppDirectoryApplication = {
    appId: 'app-id-one',
    title: 'app-title-one',
    type: mockedApplicationType,
    details: {
        url: 'https://mock-url-one',
    },
};
const mockedApplicationTwo: AppDirectoryApplication = {
    appId: 'app-id-two',
    title: 'app-title-two',
    type: mockedApplicationType,
    details: {
        url: 'https://mock-url-two',
    },
    interop: {
        intents: {
            listensFor: {
                ViewChart: { contexts: ['fdc3.chart'], resultType: 'fdc3.currency', displayName: 'View Chart' },
            },
        },
    },
};
const mockedApplicationThree: AppDirectoryApplication = {
    appId: 'app-id-three',
    title: 'app-title-three',
    type: mockedApplicationType,
    details: {
        url: 'https://mock-url-three',
    },
};

describe(`${AppDirectory.name} (directory)`, () => {
    let mockResolver: IMocked<IAppResolver>;

    let contact: Contact;
    let uuidCount: number;

    const mockedHelpers = Mock.create<typeof helpersImport>();

    beforeEach(() => {
        const mockedInstanceIds = [
            'instanceZero', // this should get assigned to the root app
            'instanceOne',
            'instanceTwo',
            'instanceThree',
            'instanceFour',
            'instanceFive',
        ];
        uuidCount = 0;
        mockResolver = Mock.create<IAppResolver>().setup(
            setupFunction('resolveAppForContext'),
            setupFunction('resolveAppForIntent'),
        );

        contact = {
            type: 'fdc3.contact',
            name: 'Joe Bloggs',
            id: {
                username: 'jo_bloggs',
                phone: '079712345678',
            },
        };

        mockedHelpers.setup(
            setupFunction('getAppDirectoryApplications', url => {
                switch (url) {
                    case mockedAppDirectoryUrl:
                        return Promise.resolve([mockedApplicationOne, mockedApplicationTwo, mockedApplicationThree]);

                    case mockedAlternateAppDirectoryUrl:
                        return Promise.resolve([
                            { ...mockedApplicationOne, details: { url: appOneAlternateUrl } },
                            { ...mockedApplicationTwo, details: { url: appTwoAlternateUrl } },
                            { ...mockedApplicationThree, details: { url: appThreeAlternateUrl } },
                        ]);

                    default:
                        return Promise.reject('Error occurred when reading apps from app directory');
                }
            }),
            setupFunction('generateUUID', () => mockedInstanceIds.shift() ?? `no-more-instance-ids_${uuidCount++}`),
        );
        registerMock(helpersImport, mockedHelpers.mock);
    });

    function createInstance(
        appDirectoryUrls?: (string | LocalAppDirectory)[],
        backoffRetry?: BackoffRetryParams,
        appId = 'mock-root-app-id',
        rootAppDirectoryEntry?: Omit<AppDirectoryApplication, 'appId'>,
    ): AppDirectory {
        return new AppDirectory(
            appId,
            Promise.resolve(mockResolver.mock),
            appDirectoryUrls,
            backoffRetry,
            rootAppDirectoryEntry,
        );
    }

    it(`should create`, () => {
        const instance = createInstance();
        expect(instance).toBeDefined();

        expect(instance.rootAppIdentifier.appId).toEqual('mock-root-app-id@localhost');
        expect(typeof instance.rootAppIdentifier.instanceId).toBe('string');
    });

    it(`should create with fully qualified app id`, () => {
        const instance = createInstance(undefined, undefined, 'fully-qualified-app-id@some-domain');

        expect(instance.rootAppIdentifier.appId).toEqual('fully-qualified-app-id@some-domain');
        expect(typeof instance.rootAppIdentifier.instanceId).toBe('string');
    });

    it(`should not include root app in applications when no rootAppDirectoryEntry is provided`, () => {
        const instance = createInstance();

        expect(instance.applications).toEqual([]);
    });

    it(`should include root app in applications when rootAppDirectoryEntry is provided`, () => {
        const rootEntry: Omit<AppDirectoryApplication, 'appId'> = {
            title: 'Root App',
            type: 'web' as AppDirectoryApplicationType,
            details: { url: 'https://root-app-url' },
            interop: {
                intents: {
                    listensFor: {
                        StartChat: { contexts: ['fdc3.contact'] },
                    },
                },
            },
        };
        const instance = createInstance(undefined, undefined, 'mock-root-app-id', rootEntry);

        expect(instance.applications).toHaveLength(1);
        expect(instance.applications[0].appId).toEqual('mock-root-app-id@localhost');
        expect(instance.applications[0].title).toEqual('Root App');
        expect(instance.applications[0].interop?.intents?.listensFor?.StartChat).toEqual({
            contexts: ['fdc3.contact'],
        });
    });

    it(`should merge rootAppDirectoryEntry appId with derived fully qualified appId`, () => {
        const rootEntry: Omit<AppDirectoryApplication, 'appId'> = {
            title: 'Root App',
            type: 'web' as AppDirectoryApplicationType,
            details: { url: 'https://root-app-url' },
        };
        const instance = createInstance(undefined, undefined, 'fully-qualified-app-id@some-domain', rootEntry);

        expect(instance.applications).toHaveLength(1);
        expect(instance.applications[0].appId).toEqual('fully-qualified-app-id@some-domain');
        expect(instance.applications[0].title).toEqual('Root App');
    });

    it(`should populate root app instance lookup with intents and contexts from rootAppDirectoryEntry so the root app instance is returned by getAppIntent`, async () => {
        const rootEntry: Omit<AppDirectoryApplication, 'appId'> = {
            title: 'Root App',
            type: 'web' as AppDirectoryApplicationType,
            details: { url: 'https://root-app-url' },
            interop: {
                intents: {
                    listensFor: {
                        StartChat: { contexts: ['fdc3.contact'] },
                    },
                },
            },
        };
        const instance = createInstance(undefined, undefined, 'mock-root-app-id', rootEntry);

        const result = await instance.getAppIntent('StartChat', contact);

        expect(result.apps).toContainEqual(
            expect.objectContaining({
                appId: 'mock-root-app-id@localhost',
                instanceId: 'instanceZero',
            }),
        );
    });

    describe.each(['intent', 'context'] as const)('newInstance resolution for %s', mode => {
        function resolve(directory: AppDirectory, app?: AppIdentifier, newInstance?: boolean) {
            return mode === 'intent'
                ? directory.resolveAppForIntent('StartChat', contact, app, newInstance)
                : directory.resolveAppForContext(contact, app, newInstance).then(result => result?.app);
        }

        function setupResolver(app: AppIdentifier) {
            mockResolver.setupFunction('resolveAppForIntent', async () => app);
            mockResolver.setupFunction('resolveAppForContext', async () => ({ intent: 'StartChat', app }));
        }

        const resolverMethod = mode === 'intent' ? 'resolveAppForIntent' : 'resolveAppForContext';

        it.each([undefined, false, true])('forwards preference %s with an app-only target', async newInstance => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne, 'StartChat', [contact]);
            const running = { appId: mockedAppIdOne, instanceId: 'instanceOne' };
            setupResolver(running);
            const result = await resolve(directory, { appId: mockedAppIdOne }, newInstance);
            expect(result).toEqual(newInstance === true ? { appId: mockedAppIdOne } : running);
            expect(mockResolver.functionCallLookup[resolverMethod]?.[0][0]).toMatchObject({
                appIdentifier: { appId: mockedAppIdOne },
                ...(newInstance == null ? {} : { newInstance }),
            });
        });

        it.each([false, true])('honors preference %s after ambiguous application selection', async newInstance => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne, 'StartChat', [contact]);
            setupResolver({ appId: mockedAppIdOne, instanceId: 'instanceOne' });
            expect(await resolve(directory, undefined, newInstance)).toEqual(
                newInstance ? { appId: mockedAppIdOne } : { appId: mockedAppIdOne, instanceId: 'instanceOne' },
            );
            expect(mockResolver.functionCallLookup[resolverMethod]?.[0][0].newInstance).toBe(newInstance);
        });

        it('ignores stale instance IDs when a new instance is requested', async () => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne, 'StartChat', [contact]);
            setupResolver({ appId: mockedAppIdOne, instanceId: 'instanceOne' });
            expect(await resolve(directory, { appId: mockedAppIdOne, instanceId: 'stale' }, true)).toEqual({
                appId: mockedAppIdOne,
            });
            expect(mockResolver.functionCallLookup[resolverMethod]?.[0][0].appIdentifier).toEqual({
                appId: mockedAppIdOne,
            });
        });

        it('rejects unknown apps even when a new instance is requested', async () => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne);
            await expect(resolve(directory, { appId: 'unknown' }, true)).rejects.toBe(
                ResolveError.TargetAppUnavailable,
            );
            expect(mockResolver.withFunction(resolverMethod)).wasNotCalled();
        });

        it.each([undefined, false])('rejects stale targeted instances with preference %s', async newInstance => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne);
            await expect(resolve(directory, { appId: mockedAppIdOne, instanceId: 'stale' }, newInstance)).rejects.toBe(
                ResolveError.TargetInstanceUnavailable,
            );
            expect(mockResolver.withFunction(resolverMethod)).wasNotCalled();
        });

        it.each([undefined, 'stale'])(
            'rejects resolver selection with instanceId=%s when launching is forbidden',
            async instanceId => {
                const directory = createInstance([mockedAppDirectoryUrl]);
                await registerApp(directory, mockedApplicationOne, 'StartChat', [contact]);
                setupResolver({ appId: mockedAppIdOne, instanceId });
                await expect(resolve(directory, { appId: mockedAppIdOne }, false)).rejects.toBe(
                    ResolveError.TargetInstanceUnavailable,
                );
            },
        );

        it('preserves an explicitly targeted running instance', async () => {
            const directory = createInstance([mockedAppDirectoryUrl]);
            await registerApp(directory, mockedApplicationOne, 'StartChat', [contact]);
            const app = { appId: mockedAppIdOne, instanceId: 'instanceOne' };
            setupResolver(app);
            expect(await resolve(directory, app, false)).toEqual(app);
            if (mode === 'context') {
                expect(mockResolver.functionCallLookup[resolverMethod]?.[0][0].appIdentifier).toEqual(app);
            } else {
                expect(mockResolver.withFunction(resolverMethod)).wasNotCalled();
            }
        });
    });

    describe(`resolveAppForIntent`, () => {
        it(`should return passed app identifier if instance id is populated`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
            };

            const result = await instance.resolveAppForIntent('StartChat', { type: 'contact' }, identifier);

            expect(result).toStrictEqual(identifier);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should return app from resolver when instanceId is not present on app identifier`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', []);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const identifier: AppIdentifier = {
                appId: mockedAppIdOne,
            };

            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                ...identifier,
                instanceId: 'fully-qualified-instanceid',
            };

            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            const result = await instance.resolveAppForIntent('StartChat', contact, identifier);

            const expectedPayload: ResolveForIntentPayload = {
                context: contact,
                intent: 'StartChat',
                appIdentifier: identifier,
                appManifests: {},
                appIntent: {
                    apps: [
                        {
                            appId: mockedAppIdOne,
                            instanceId: 'instanceOne',
                            version: undefined,
                            title: 'app-title-one',
                            tooltip: undefined,
                            description: undefined,
                            icons: undefined,
                            screenshots: undefined,
                            instanceMetadata: undefined,
                        },
                        {
                            appId: mockedAppIdTwo,
                            instanceId: 'instanceThree',
                            version: undefined,
                            title: 'app-title-two',
                            tooltip: undefined,
                            description: undefined,
                            icons: undefined,
                            screenshots: undefined,
                            instanceMetadata: undefined,
                        },
                    ],
                    intent: { name: 'StartChat', displayName: undefined },
                },
            };

            expect(result).toStrictEqual(qualifiedIdentifier);
            expect(
                mockResolver.withFunction('resolveAppForIntent').withParametersEqualTo(expectedPayload),
            ).wasCalledOnce();
        });

        it(`should reject Promise with error message from ResolveError if appIdentifier passed is not known to desktop agent`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const identifier = {
                appId: 'completely-unknown-appid',
            };

            const result = instance.resolveAppForIntent('StartChat', { type: 'contact' }, identifier);

            await expect(result).rejects.toEqual(ResolveError.TargetAppUnavailable);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should resolve unqualified appId to known fully-qualified appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const identifier: AppIdentifier = {
                appId: 'app-id-one',
            };

            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'fully-qualified-instanceid',
            };

            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            const result = await instance.resolveAppForIntent('StartChat', contact, identifier);

            expect(result).toStrictEqual(qualifiedIdentifier);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasCalledOnce();
        });

        it(`should reject Promise with TargetAppUnavailable for fully-qualified appId from a different hostname`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-one@different-hostname',
                instanceId: 'instanceOne',
            };

            const result = instance.resolveAppForIntent('StartChat', { type: 'contact' }, identifier);

            await expect(result).rejects.toEqual(ResolveError.TargetAppUnavailable);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should reject Promise with TargetInstanceUnavailable error if appId is known to the directory but instanceId is not`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);

            const identifier = {
                appId: mockedAppIdOne,
                instanceId: 'unknown-instance-id',
            };

            const result = instance.resolveAppForIntent('StartChat', { type: 'contact' }, identifier);

            await expect(result).rejects.toEqual(ResolveError.TargetInstanceUnavailable);
            expect(mockResolver.withFunction('resolveAppForContext')).wasNotCalled();
        });

        it(`should reject with NoAppsFound when fully qualified app instance does not support the intent/context combination`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [{ type: 'fdc3.contact' }]);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
            };

            const result = instance.resolveAppForIntent('StartChat', { type: 'fdc3.instrument' }, identifier);

            await expect(result).rejects.toEqual(ResolveError.NoAppsFound);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should return fully qualified app identifier when instance supports the intent/context combination`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [{ type: 'fdc3.contact' }]);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
            };

            const result = await instance.resolveAppForIntent('StartChat', { type: 'fdc3.contact' }, identifier);

            expect(result).toStrictEqual(identifier);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should return fully qualified app identifier when instance has no contexts registered for the intent (empty context array)`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
            };

            const result = await instance.resolveAppForIntent('StartChat', { type: 'fdc3.contact' }, identifier);

            expect(result).toStrictEqual(identifier);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });

        it(`should return fully qualified app identifier when instance has no intent registered at all`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne);

            const identifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
            };

            const result = await instance.resolveAppForIntent('StartChat', { type: 'fdc3.contact' }, identifier);

            expect(result).toStrictEqual(identifier);
            expect(mockResolver.withFunction('resolveAppForIntent')).wasNotCalled();
        });
    });

    describe(`resolveAppForContext`, () => {
        it(`should return ResolveForContextResponse containing app and intent from resolver`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: mockedAppIdOne,
                instanceId: 'fully-qualified-instanceid',
            };

            mockResolver.setupFunction('resolveAppForContext', () =>
                Promise.resolve({
                    intent: 'StartChat',
                    app: qualifiedIdentifier,
                }),
            );

            const result = await instance.resolveAppForContext(contact);

            const expectedPayload: ResolveForContextPayload = {
                context: contact,
                appIdentifier: undefined,
                appManifests: {},
                appIntents: [
                    {
                        apps: [
                            {
                                appId: mockedAppIdOne,
                                instanceId: 'instanceOne',
                                version: undefined,
                                title: 'app-title-one',
                                tooltip: undefined,
                                description: undefined,
                                icons: undefined,
                                screenshots: undefined,
                                instanceMetadata: undefined,
                            },
                            {
                                appId: mockedAppIdTwo,
                                instanceId: 'instanceThree',
                                version: undefined,
                                title: 'app-title-two',
                                tooltip: undefined,
                                description: undefined,
                                icons: undefined,
                                screenshots: undefined,
                                instanceMetadata: undefined,
                            },
                        ],
                        intent: { name: 'StartChat', displayName: undefined },
                    },
                    {
                        apps: [
                            {
                                appId: mockedAppIdTwo,
                                instanceId: 'instanceTwo',
                                version: undefined,
                                title: 'app-title-two',
                                tooltip: undefined,
                                description: undefined,
                                icons: undefined,
                                screenshots: undefined,
                                instanceMetadata: undefined,
                            },
                        ],
                        intent: { name: 'StartEmail', displayName: undefined },
                    },
                ],
            };

            expectedPayload.appIntents!.push({
                apps: [
                    {
                        appId: mockedAppIdThree,
                        instanceId: 'instanceFour',
                        title: 'app-title-three',
                        description: undefined,
                        icons: undefined,
                        screenshots: undefined,
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { name: 'ViewHoldings', displayName: undefined },
            });

            expect(result).toStrictEqual({
                intent: 'StartChat',
                app: qualifiedIdentifier,
            });
            expect(
                mockResolver.withFunction('resolveAppForContext').withParametersEqualTo(expectedPayload),
            ).wasCalledOnce();
        });

        it(`should reject Promise with TargetAppUnavailable error if appId passed is not known to the directory`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const identifier = {
                appId: `non-fully-qualified-app-id`,
            };

            const result = instance.resolveAppForContext(contact, identifier);

            await expect(result).rejects.toEqual(ResolveError.TargetAppUnavailable);
            expect(mockResolver.withFunction('resolveAppForContext')).wasNotCalled();
        });

        it(`should reject Promise with TargetInstanceUnavailable error if appId is known to the directory but instanceId is not`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const identifier = {
                appId: mockedAppIdOne,
                instanceId: 'unknown-instance-id',
            };

            const result = instance.resolveAppForContext(contact, identifier);

            await expect(result).rejects.toEqual(ResolveError.TargetInstanceUnavailable);
            expect(mockResolver.withFunction('resolveAppForContext')).wasNotCalled();
        });
    });

    describe(`registerIntentListener`, () => {
        it.skip(`should add new instance to directory if instance registering intent has not already been added`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'instanceOne');

            await instance.registerIntentListener({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat', [
                { type: contact.type },
            ]);

            await expect(instance.getAppInstances(mockedAppIdOne)).resolves.toEqual([
                { appId: mockedAppIdOne, instanceId: 'instanceOne' },
            ]);
        });

        it(`should add new intent to list of intents instance can handle`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'instanceOne');

            await instance.registerIntentListener(
                { appId: mockedAppIdOne, instanceId: 'instanceOne' },
                'notAKnownIntent',
                [{ type: contact.type }],
            );

            expect(await instance.getAppIntent('notAKnownIntent')).toEqual({
                apps: [
                    {
                        appId: mockedAppIdOne,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceOne',
                        screenshots: undefined,
                        title: 'app-title-one',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { name: 'notAKnownIntent', displayName: undefined },
            });
        });

        it(`should not duplicate intents when adding to list of intents instance can handle`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'instanceOne');

            await instance.registerIntentListener({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat', [
                { type: contact.type },
            ]);
            await instance.registerIntentListener({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat', [
                { type: 'fdc3.contactList' },
            ]);

            await expect(
                instance.getContextForAppIntent({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat'),
            ).resolves.toEqual([{ type: contact.type }, { type: 'fdc3.contactList' }]);
        });

        it(`should reject Promise with ResolveError.TargetAppUnavailable message if app is unknown`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await expect(
                instance.registerIntentListener(
                    { appId: `unqualified-app-id`, instanceId: 'instanceOne' },
                    'StartChat',
                    [{ type: contact.type }],
                ),
            ).rejects.toEqual(ResolveError.TargetAppUnavailable);
        });

        it(`should not duplicate contexts of the same type when registering intent listener multiple times`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne);

            await instance.registerIntentListener({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat', [
                { type: 'fdc3.contact' },
            ]);
            await instance.registerIntentListener({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat', [
                { type: 'fdc3.contact' },
            ]);

            await expect(
                instance.getContextForAppIntent({ appId: mockedAppIdOne, instanceId: 'instanceOne' }, 'StartChat'),
            ).resolves.toEqual([{ type: 'fdc3.contact' }]);
        });
    });

    describe(`getAppInstances`, () => {
        it(`should return array of all appIdentifiers in directory with appId that matches passed appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', []);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppInstances(mockedAppIdOne);

            expect(result).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceOne',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceFive',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });

        it(`should return empty array when app is known to desktop agent but specified app has no registered instances`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationTwo, 'StartEmail', []);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getAppInstances(mockedAppIdOne);

            expect(result).toEqual([]);
        });

        it(`should return undefined if app is not known to desktop agent`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationTwo, 'StartEmail', []);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getAppInstances(mockedAppIdFour);

            expect(result).toBeUndefined();
        });

        it(`should resolve unqualified appId to matching fully-qualified appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppInstances('app-id-one');

            expect(result).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceOne',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });

        it(`should return undefined for fully-qualified appId from a different hostname`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppInstances('app-id-one@different-hostname');

            expect(result).toBeUndefined();
        });

        it('should return multiple app instances from different hostnames that match the unqualified appId if multiple fully qualified appIds exist in the directory', async () => {
            const instance = createInstance([mockedAppDirectoryUrl, mockedAlternateAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);
            await registerApp(
                instance,
                { ...mockedApplicationOne, details: { url: appOneAlternateUrl } },
                'StartChat',
                [],
            );

            const result = await instance.getAppInstances('app-id-one');

            expect(result).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceOne',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
                {
                    appId: 'app-id-one@mock-alternate-directory',
                    instanceId: 'instanceTwo',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });
    });

    describe(`getAppMetadata`, () => {
        it(`should return AppMetadata for app associated with appId passed to it`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });

            expect(result).toEqual({
                appId: mockedAppIdOne,
                instanceId: 'instanceOne',
                description: undefined,
                icons: undefined,
                screenshots: undefined,
                title: 'app-title-one',
                tooltip: undefined,
                version: undefined,
                instanceMetadata: undefined,
            });
        });

        it(`should return undefined if app is not known to desktop agent`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const result = await instance.getAppMetadata({
                appId: `completely-unknown-app-id`,
                instanceId: 'instanceOne',
            });

            expect(result).toBeUndefined();
        });

        it(`should resolve unqualified appId to matching fully-qualified appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppMetadata({ appId: 'app-id-one', instanceId: 'instanceOne' });

            expect(result).toEqual({
                appId: 'app-id-one',
                instanceId: 'instanceOne',
                description: undefined,
                icons: undefined,
                screenshots: undefined,
                title: 'app-title-one',
                tooltip: undefined,
                version: undefined,
                instanceMetadata: undefined,
            });
        });

        it(`should return undefined for fully-qualified appId from a different hostname`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const result = await instance.getAppMetadata({
                appId: 'app-id-one@different-hostname',
                instanceId: 'instanceOne',
            });

            expect(result).toBeUndefined();
        });
    });

    describe(`getContextForAppIntent`, () => {
        it('should return an array of all contexts which are handled by given intent and given app', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [{ type: contact.type }]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [{ type: contact.type }]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [{ type: contact.type }]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getContextForAppIntent(
                { appId: mockedAppIdTwo, instanceId: 'instanceThree' },
                'StartEmail',
            );

            expect(result).toStrictEqual([{ type: contact.type, name: undefined, id: undefined }]);
        });

        it('should return empty array if given intent cannot be resolved by given app', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getContextForAppIntent({ appId: mockedAppIdThree }, 'StartChat');

            expect(result).toStrictEqual([]);
        });

        it(`should return undefined if app is not known to desktop agent`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const result = await instance.getContextForAppIntent({ appId: `non-fully-qualified-app-id` }, 'StartChat');

            expect(result).toBeUndefined();
        });
    });

    describe(`getAppIntentsForContext`, () => {
        it('should return appIntents containing intents which handle the given context and the apps that resolve them', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getAppIntentsForContext(contact);

            const expectedResult: AppIntent[] = [
                {
                    apps: [
                        {
                            appId: mockedAppIdOne,
                            description: undefined,
                            icons: undefined,
                            instanceId: 'instanceOne',
                            screenshots: undefined,
                            title: 'app-title-one',
                            tooltip: undefined,
                            version: undefined,
                            instanceMetadata: undefined,
                        },
                        {
                            appId: mockedAppIdTwo,
                            description: undefined,
                            icons: undefined,
                            instanceId: 'instanceThree',
                            screenshots: undefined,
                            title: 'app-title-two',
                            tooltip: undefined,
                            version: undefined,
                            instanceMetadata: undefined,
                        },
                    ],
                    intent: { name: 'StartChat', displayName: undefined },
                },
                {
                    apps: [
                        {
                            appId: mockedAppIdTwo,
                            description: undefined,
                            icons: undefined,
                            instanceId: 'instanceTwo',
                            screenshots: undefined,
                            title: 'app-title-two',
                            tooltip: undefined,
                            version: undefined,
                            instanceMetadata: undefined,
                        },
                    ],
                    intent: { name: 'StartEmail', displayName: undefined },
                },
            ];

            expectedResult.push({
                apps: [
                    {
                        appId: mockedAppIdThree,
                        instanceId: 'instanceFour',
                        title: 'app-title-three',
                        description: undefined,
                        icons: undefined,
                        screenshots: undefined,
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { name: 'ViewHoldings', displayName: undefined },
            });

            expect(result).toEqual(expectedResult);
        });

        it('should return appIntents containing intents, and the apps that resolve them and return result of resultType when resolving the intent, if resultType is passed', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const result = await instance.getAppIntentsForContext({ type: 'fdc3.chart' }, 'fdc3.currency');

            expect(result).toStrictEqual([
                {
                    apps: [
                        {
                            appId: 'app-id-two@mock-app-directory',
                            description: undefined,
                            icons: undefined,
                            instanceId: undefined,
                            screenshots: undefined,
                            title: 'app-title-two',
                            tooltip: undefined,
                            version: undefined,
                            instanceMetadata: undefined,
                        },
                    ],
                    intent: { displayName: 'View Chart', name: 'ViewChart' },
                },
            ]);
        });
    });

    it('should filter running instances by their declared result type and omit intents with no matches', async () => {
        const instance = createInstance([mockedAppDirectoryUrl]);
        await registerApp(instance, mockedApplicationTwo);
        await registerApp(instance, mockedApplicationOne, 'DynamicIntent', [{ type: 'fdc3.chart' }]);

        const matching = await instance.getAppIntent('ViewChart', undefined, 'fdc3.currency');
        expect(matching.apps).toHaveLength(2);
        expect(matching.apps).toContainEqual(
            expect.objectContaining({ appId: mockedAppIdTwo, instanceId: 'instanceOne' }),
        );
        expect((await instance.getAppIntent('ViewChart', undefined, 'fdc3.contact')).apps).toEqual([]);
        // A dynamic listener without a declared result type cannot satisfy a result-type filter.
        expect((await instance.getAppIntent('DynamicIntent', undefined, 'fdc3.currency')).apps).toEqual([]);
        const intents = await instance.getAppIntentsForContext({ type: 'fdc3.chart' }, 'fdc3.currency');
        expect(intents.map(result => result.intent.name)).toEqual(['ViewChart']);
        expect(await instance.getAppIntentsForContext({ type: 'fdc3.chart' }, 'fdc3.contact')).toEqual([]);
    });

    describe(`getAppIntent`, () => {
        it('should return appIntent containing all apps that handle given intent', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getAppIntent('StartChat');

            expect(result).toEqual({
                apps: [
                    {
                        appId: mockedAppIdOne,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceOne',
                        screenshots: undefined,
                        title: 'app-title-one',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                    {
                        appId: mockedAppIdTwo,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceThree',
                        screenshots: undefined,
                        title: 'app-title-two',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { displayName: undefined, name: 'StartChat' },
            });
        });

        it('should return appIntent containing all apps that handle given intent and context, if one is passed', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartEmail', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', [{ type: 'some other context' }]);
            await registerApp(instance, mockedApplicationThree, 'ViewHoldings', []);

            const result = await instance.getAppIntent('StartChat', contact);

            expect(result).toStrictEqual({
                apps: [
                    {
                        appId: mockedAppIdOne,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceOne',
                        screenshots: undefined,
                        title: 'app-title-one',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                    {
                        appId: mockedAppIdTwo,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceThree',
                        screenshots: undefined,
                        title: 'app-title-two',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { displayName: undefined, name: 'StartChat' },
            });
        });

        it('should return appIntent containing all apps that return result of resultType when handling given intent, if resultType is passed', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const result = await instance.getAppIntent('ViewChart', undefined, 'fdc3.currency');

            expect(result).toStrictEqual({
                apps: [
                    {
                        appId: 'app-id-two@mock-app-directory',
                        description: undefined,
                        icons: undefined,
                        instanceId: undefined,
                        screenshots: undefined,
                        title: 'app-title-two',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: { displayName: 'View Chart', name: 'ViewChart' },
            });
        });

        it(`should include apps with empty context array when context is passed (dynamic intent listeners)`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);
            await registerApp(instance, mockedApplicationTwo, 'StartChat', []);

            const result = await instance.getAppIntent('StartChat', contact);

            expect(result.apps.length).toBe(2);

            expect(result).toEqual({
                apps: [
                    {
                        appId: mockedAppIdOne,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceOne',
                        screenshots: undefined,
                        title: 'app-title-one',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                    {
                        appId: mockedAppIdTwo,
                        description: undefined,
                        icons: undefined,
                        instanceId: 'instanceTwo',
                        screenshots: undefined,
                        title: 'app-title-two',
                        tooltip: undefined,
                        version: undefined,
                        instanceMetadata: undefined,
                    },
                ],
                intent: {
                    displayName: undefined,
                    name: 'StartChat',
                },
            });
        });

        it('should use displayName from app directory entry when available', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const result = await instance.getAppIntent('ViewChart');

            expect(result.intent).toEqual({ name: 'ViewChart', displayName: 'View Chart' });
        });

        it('should leave displayName undefined when no app defines a displayName', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await registerApp(instance, mockedApplicationOne, 'StartChat', [contact]);

            const result = await instance.getAppIntent('StartChat');

            expect(result.intent).toEqual({ name: 'StartChat', displayName: undefined });
        });
    });

    describe(`loadAppDirectory`, () => {
        it(`should add all apps in single app directory`, async () => {
            const backoffRetry: BackoffRetryParams = {
                baseDelay: 123,
                maxAttempts: 5,
            };
            const instance = createInstance([mockedAppDirectoryUrl], backoffRetry);

            await wait();

            expect(
                mockedHelpers
                    .withFunction('getAppDirectoryApplications')
                    .withParametersEqualTo(mockedAppDirectoryUrl, backoffRetry),
            ).wasCalledOnce();

            expect(await instance.getAppMetadata({ appId: mockedAppIdOne })).toEqual({
                appId: mockedAppIdOne,
                title: mockedApplicationOne.title,
            });
        });

        it(`should do nothing if no app directory urls are passed`, async () => {
            createInstance([]);

            expect(mockedHelpers.withFunction('getAppDirectoryApplications')).wasNotCalled();
        });

        it(`should do nothing if no app directory is passed`, async () => {
            createInstance();

            expect(mockedHelpers.withFunction('getAppDirectoryApplications')).wasNotCalled();
        });

        it(`should add all apps in multiple app directories`, async () => {
            const instance = createInstance(['https://incorrect-mock-app-directory', mockedAppDirectoryUrl]);

            await wait();

            expect(
                mockedHelpers
                    .withFunction('getAppDirectoryApplications')
                    .withParametersEqualTo(mockedAppDirectoryUrl, undefined),
            ).wasCalledOnce();

            expect(await instance.getAppMetadata({ appId: mockedAppIdOne })).toEqual({
                appId: mockedAppIdOne,
                title: mockedApplicationOne.title,
            });
        });

        it(`should add locally defined app directories`, async () => {
            const instance = createInstance([
                {
                    host: 'my-app.com',
                    apps: [
                        createWebAppDirectoryEntry('localAppIdOne', 'http://my-app.com/path', 'My First App'),
                        createWebAppDirectoryEntry('localAppIdTwo', 'http://my-app.com/otherPath', 'My Other App'),
                    ],
                },
                mockedAppDirectoryUrl,
            ]);

            await wait();

            expect(
                mockedHelpers
                    .withFunction('getAppDirectoryApplications')
                    .withParametersEqualTo(mockedAppDirectoryUrl, undefined)
                    .strict(),
            ).wasCalledOnce();

            expect(await instance.getAppMetadata({ appId: mockedAppIdOne })).toEqual({
                appId: mockedAppIdOne,
                title: mockedApplicationOne.title,
            });

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My First App',
            });

            expect(await instance.getAppMetadata({ appId: 'localAppIdTwo@my-app.com' })).toEqual({
                appId: 'localAppIdTwo@my-app.com',
                title: 'My Other App',
            });
        });

        it('should add app when iterator emits app after initial load', async () => {
            let emitFunction:
                ((value: AppDirectoryApplication) => Promise<IteratorResult<AppDirectoryApplication>>) | undefined;

            const updates: AsyncIterator<AppDirectoryApplication> = {
                next: async () => {
                    const nextPromise = new Promise<IteratorResult<AppDirectoryApplication>>(resolve => {
                        emitFunction = value => {
                            resolve({ done: false, value });

                            return nextPromise;
                        };
                    });

                    return nextPromise;
                },
            };

            const instance = createInstance([
                {
                    host: 'my-app.com',
                    apps: [],
                    updates,
                },
                mockedAppDirectoryUrl,
            ]);

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toBeUndefined();

            await emitFunction?.(createWebAppDirectoryEntry('localAppIdOne', 'http://my-app.com/path', 'My First App'));

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My First App',
            });

            expect(await instance.getAppMetadata({ appId: 'localAppIdTwo@my-app.com' })).toBeUndefined();

            await emitFunction?.(
                createWebAppDirectoryEntry('localAppIdTwo', 'http://my-app.com/otherPath', 'My Other App'),
            );

            expect(await instance.getAppMetadata({ appId: 'localAppIdTwo@my-app.com' })).toEqual({
                appId: 'localAppIdTwo@my-app.com',
                title: 'My Other App',
            });
        });

        it(`should not clear app instances when an existing local app directory entry is updated`, async () => {
            let emitFunction:
                ((value: AppDirectoryApplication) => Promise<IteratorResult<AppDirectoryApplication>>) | undefined;

            const updates: AsyncIterator<AppDirectoryApplication> = {
                next: async () => {
                    const nextPromise = new Promise<IteratorResult<AppDirectoryApplication>>(resolve => {
                        emitFunction = value => {
                            resolve({ done: false, value });

                            return nextPromise;
                        };
                    });

                    return nextPromise;
                },
            };

            const instance = createInstance([
                {
                    host: 'my-app.com',
                    apps: [],
                    updates,
                },
                mockedAppDirectoryUrl,
            ]);

            await emitFunction?.(createWebAppDirectoryEntry('localAppIdOne', 'http://my-app.com/path', 'My First App'));

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My First App',
            });

            await instance.registerNewInstance('http://my-app.com/path');

            let appInstances = await instance.getAppInstances('localAppIdOne@my-app.com');

            expect(appInstances).toEqual([
                {
                    appId: 'localAppIdOne@my-app.com',
                    instanceId: 'instanceOne',
                    title: 'My First App',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My First App',
            });

            await emitFunction?.(
                createWebAppDirectoryEntry('localAppIdOne', 'http://my-app.com/path', 'My MODIFIED First App'),
            );

            appInstances = await instance.getAppInstances('localAppIdOne@my-app.com');

            // instance should still be retained
            expect(appInstances).toEqual([
                {
                    appId: 'localAppIdOne@my-app.com',
                    instanceId: 'instanceOne',
                    title: 'My MODIFIED First App',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);

            // title should be updated
            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My MODIFIED First App',
            });
        });

        it('should add multiple apps when iterator emits apps after initial load', async () => {
            let emitFunction:
                ((value: AppDirectoryApplication[]) => Promise<IteratorResult<AppDirectoryApplication[]>>) | undefined;

            const updates: AsyncIterator<AppDirectoryApplication[]> = {
                next: async () => {
                    const nextPromise = new Promise<IteratorResult<AppDirectoryApplication[]>>(resolve => {
                        emitFunction = value => {
                            resolve({ done: false, value });

                            return nextPromise;
                        };
                    });

                    return nextPromise;
                },
            };

            const instance = createInstance([
                {
                    host: 'my-app.com',
                    apps: [],
                    updates,
                },
                mockedAppDirectoryUrl,
            ]);

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toBeUndefined();
            expect(await instance.getAppMetadata({ appId: 'localAppIdTwo@my-app.com' })).toBeUndefined();

            await emitFunction?.([
                createWebAppDirectoryEntry('localAppIdOne', 'http://my-app.com/path', 'My First App'),
                createWebAppDirectoryEntry('localAppIdTwo', 'http://my-app.com/otherPath', 'My Other App'),
            ]);

            expect(await instance.getAppMetadata({ appId: 'localAppIdOne@my-app.com' })).toEqual({
                appId: 'localAppIdOne@my-app.com',
                title: 'My First App',
            });

            expect(await instance.getAppMetadata({ appId: 'localAppIdTwo@my-app.com' })).toEqual({
                appId: 'localAppIdTwo@my-app.com',
                title: 'My Other App',
            });
        });
    });

    describe(`getAppDirectoryApplication`, () => {
        it(`should return object of AppDirectoryApplication type for passed appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const app = await instance.getAppDirectoryApplication(mockedAppIdOne);

            expect(app).toEqual({
                appId: mockedAppIdOne,
                details: {
                    url: 'https://mock-url-one',
                },
                title: 'app-title-one',
                type: 'web',
            });
        });

        it(`should return undefined if app is not known to desktop agent`, async () => {
            const instance = createInstance();

            const app = await instance.getAppDirectoryApplication('unknown-app-id');

            expect(app).toBeUndefined();
        });

        it(`should resolve unqualified appId to matching fully-qualified appId`, async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const app = await instance.getAppDirectoryApplication('app-id-one');

            expect(app).toEqual({
                appId: mockedAppIdOne,
                details: {
                    url: 'https://mock-url-one',
                },
                title: 'app-title-one',
                type: 'web',
            });
        });
    });

    describe('resolveAppIdFromIdentityUrl', () => {
        it('should resolve the appId that registerNewInstance assigns for the same identity url', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const resolvedAppId = await instance.resolveAppIdFromIdentityUrl('https://mock-url-two');
            const { identifier } = await instance.registerNewInstance('https://mock-url-two');

            expect(resolvedAppId).toBeDefined();
            expect(resolvedAppId).toBe(identifier.appId);
        });

        it('should resolve an identity url that carries extra query params', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            const resolvedAppId = await instance.resolveAppIdFromIdentityUrl('https://mock-url-two?extra=param#hash');
            const { identifier } = await instance.registerNewInstance('https://mock-url-two?extra=param#hash');

            expect(resolvedAppId).toBe(identifier.appId);
        });

        it('should resolve undefined for an identity url matching no directory entry', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            expect(await instance.resolveAppIdFromIdentityUrl('https://unknown.example.com')).toBeUndefined();
        });

        it('should not register an instance', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            await instance.resolveAppIdFromIdentityUrl('https://mock-url-two');

            expect(await instance.getAppInstances(mockedAppIdTwo)).toEqual([]);
        });
    });

    describe('registerNewInstance', () => {
        it('should copy intents from app directory into new instance lookup so instance resolves those intents', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            // mockedApplicationTwo has ViewChart intent with context 'fdc3.chart'
            const { identifier } = await instance.registerNewInstance('https://mock-url-two');

            const contexts = await instance.getContextForAppIntent(identifier, 'ViewChart');

            expect(contexts).toEqual([{ type: 'fdc3.chart' }]);
        });

        it('should create empty intent lookup for apps without interop intents', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);

            // mockedApplicationOne has no interop intents defined
            const { identifier } = await instance.registerNewInstance('https://mock-url-one');

            const contexts = await instance.getContextForAppIntent(identifier, 'SomeIntent');

            expect(contexts).toBeUndefined();
        });
    });

    describe('removeDisconnectedApp', () => {
        it('should remove a specific disconnected app instance from the directory', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            // Remove instanceOne
            instance.removeDisconnectedApp({ appId: mockedAppIdOne, instanceId: 'instanceOne' });

            const appInstances = await instance.getAppInstances(mockedAppIdOne);
            expect(appInstances).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceTwo',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });

        it('should do nothing if app is not known to the directory', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            // Try to remove an unknown app
            instance.removeDisconnectedApp({ appId: 'unknown-app-id', instanceId: 'instanceX' });

            const appInstances = await instance.getAppInstances(mockedAppIdOne);
            expect(appInstances).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceOne',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });

        it('should do nothing if instanceId is not known for the app', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            // Try to remove an unknown instanceId
            instance.removeDisconnectedApp({ appId: mockedAppIdOne, instanceId: 'unknown-instance-id' });

            const appInstances = await instance.getAppInstances(mockedAppIdOne);
            expect(appInstances).toEqual([
                {
                    appId: mockedAppIdOne,
                    instanceId: 'instanceOne',
                    title: 'app-title-one',
                    version: undefined,
                    tooltip: undefined,
                    description: undefined,
                    icons: undefined,
                    screenshots: undefined,
                    instanceMetadata: undefined,
                },
            ]);
        });
    });

    describe('updateInstanceMetadata', () => {
        it('should update metadata for a registered instance', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const metadata = { customField: 'customValue', version: '1.0' };
            instance.updateInstanceMetadata('instanceOne', metadata);

            const appMetadata = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });

            expect(appMetadata?.instanceMetadata).toEqual(metadata);
        });

        it('should update metadata with different data types', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const metadata = {
                stringField: 'test',
                numberField: 42,
                booleanField: true,
                arrayField: [1, 2, 3],
                objectField: { nested: 'value' },
            };
            instance.updateInstanceMetadata('instanceOne', metadata);

            const appMetadata = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });

            expect(appMetadata?.instanceMetadata).toEqual(metadata);
        });

        it('should update metadata for multiple instances independently', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const metadata1 = { instance: 'first' };
            const metadata2 = { instance: 'second' };

            instance.updateInstanceMetadata('instanceOne', metadata1);
            instance.updateInstanceMetadata('instanceTwo', metadata2);

            const appMetadata1 = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });
            const appMetadata2 = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceTwo' });

            expect(appMetadata1?.instanceMetadata).toEqual(metadata1);
            expect(appMetadata2?.instanceMetadata).toEqual(metadata2);
        });

        it('should replace previous metadata when updating', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const metadata1 = { status: 'initial' };
            const metadata2 = { status: 'updated' };

            instance.updateInstanceMetadata('instanceOne', metadata1);
            let appMetadata = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });
            expect(appMetadata?.instanceMetadata).toEqual(metadata1);

            instance.updateInstanceMetadata('instanceOne', metadata2);
            appMetadata = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });
            expect(appMetadata?.instanceMetadata).toEqual(metadata2);
        });

        it('should not update metadata for unknown instance', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            const metadata = { test: 'value' };
            instance.updateInstanceMetadata('unknown-instance-id', metadata);

            // Should not throw and should not store metadata for unknown instance
            expect(() => instance.updateInstanceMetadata('unknown-instance-id', metadata)).not.toThrow();
        });

        it('should support empty metadata object', async () => {
            const instance = createInstance([mockedAppDirectoryUrl]);
            await registerApp(instance, mockedApplicationOne, 'StartChat', []);

            instance.updateInstanceMetadata('instanceOne', {});

            const appMetadata = await instance.getAppMetadata({ appId: mockedAppIdOne, instanceId: 'instanceOne' });

            expect(appMetadata?.instanceMetadata).toEqual({});
        });
    });

    describe('buildAppHostManifestLookup', () => {
        const msHostManifestKey = 'MorganStanley.fdc3-web';

        const mockedApplicationWithHostManifest: AppDirectoryApplication = {
            appId: 'app-id-with-manifest',
            title: 'app-with-manifest',
            type: mockedApplicationType,
            details: {
                url: 'https://mock-url-manifest',
            },
            hostManifests: {
                [msHostManifestKey]: { singleton: true },
            },
        };

        const mockedApplicationWithNonMSHostManifest: AppDirectoryApplication = {
            appId: 'app-id-other-manifest',
            title: 'app-with-other-manifest',
            type: mockedApplicationType,
            details: {
                url: 'https://mock-url-other-manifest',
            },
            hostManifests: {
                'other-manifest-key': { someProperty: 'value' },
            },
        };

        const mockedApplicationWithInvalidHostManifest: AppDirectoryApplication = {
            appId: 'app-id-invalid-manifest',
            title: 'app-with-invalid-manifest',
            type: mockedApplicationType,
            details: {
                url: 'https://mock-url-invalid-manifest',
            },
            hostManifests: {
                [msHostManifestKey]: 'https://some-uri-string',
            },
        };

        it('should include apps with valid MS host manifest in appManifests passed to resolver', async () => {
            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([mockedApplicationWithHostManifest]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);
            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-with-manifest@mock-app-directory',
                instanceId: 'resolved-instance',
            };
            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            await instance.resolveAppForIntent('SomeIntent', contact, undefined);

            expect(mockResolver.withFunction('resolveAppForIntent')).wasCalledOnce();
            expect(mockResolver.functionCallLookup['resolveAppForIntent']?.[0][0].appManifests).toEqual({
                'app-id-with-manifest@mock-app-directory': { singleton: true },
            });
        });

        it('should return empty appManifests when no apps have MS host manifest', async () => {
            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([mockedApplicationWithNonMSHostManifest]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);
            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-other-manifest@mock-app-directory',
                instanceId: 'resolved-instance',
            };
            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            await instance.resolveAppForIntent('SomeIntent', contact, undefined);

            expect(mockResolver.withFunction('resolveAppForIntent')).wasCalledOnce();
            expect(mockResolver.functionCallLookup['resolveAppForIntent']?.[0][0].appManifests).toEqual({});
        });

        it('should exclude apps with invalid (non-object) MS host manifest', async () => {
            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([mockedApplicationWithInvalidHostManifest]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);
            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-invalid-manifest@mock-app-directory',
                instanceId: 'resolved-instance',
            };
            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            await instance.resolveAppForIntent('SomeIntent', contact, undefined);

            expect(mockResolver.withFunction('resolveAppForIntent')).wasCalledOnce();
            expect(mockResolver.functionCallLookup['resolveAppForIntent']?.[0][0].appManifests).toEqual({});
        });

        it('should include multiple apps with valid MS host manifests', async () => {
            const anotherAppWithManifest: AppDirectoryApplication = {
                appId: 'app-id-another-manifest',
                title: 'another-app-with-manifest',
                type: mockedApplicationType,
                details: {
                    url: 'https://mock-url-another',
                },
                hostManifests: {
                    [msHostManifestKey]: { singleton: false },
                },
            };

            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([mockedApplicationWithHostManifest, anotherAppWithManifest]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);
            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-with-manifest@mock-app-directory',
                instanceId: 'resolved-instance',
            };
            mockResolver.setupFunction('resolveAppForIntent', () => Promise.resolve(qualifiedIdentifier));

            await instance.resolveAppForIntent('SomeIntent', contact, undefined);

            expect(mockResolver.withFunction('resolveAppForIntent')).wasCalledOnce();
            expect(mockResolver.functionCallLookup['resolveAppForIntent']?.[0][0].appManifests).toEqual({
                'app-id-with-manifest@mock-app-directory': { singleton: true },
                'app-id-another-manifest@mock-app-directory': { singleton: false },
            });
        });

        it('should include MS host manifest in appManifests passed to resolveAppForContext', async () => {
            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([mockedApplicationWithHostManifest]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);
            const qualifiedIdentifier: FullyQualifiedAppIdentifier = {
                appId: 'app-id-with-manifest@mock-app-directory',
                instanceId: 'resolved-instance',
            };
            mockResolver.setupFunction('resolveAppForContext', () =>
                Promise.resolve({ intent: 'SomeIntent', app: qualifiedIdentifier }),
            );

            await instance.resolveAppForContext(contact, undefined);

            expect(mockResolver.withFunction('resolveAppForContext')).wasCalledOnce();
            expect(mockResolver.functionCallLookup['resolveAppForContext']?.[0][0].appManifests).toEqual({
                'app-id-with-manifest@mock-app-directory': { singleton: true },
            });
        });

        it('should prefer query-parameter apps over an origin-only app on the same host', async () => {
            const originApp = createWebAppDirectoryEntry('origin-app', 'http://mydomain', 'Origin App');
            const queryAppOne = createWebAppDirectoryEntry('query-app-one', 'http://mydomain?fdc=app1', 'App 1');
            const queryAppTwo = createWebAppDirectoryEntry('query-app-two', 'http://mydomain?fdc=app2', 'App 2');

            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([originApp, queryAppOne, queryAppTwo]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);

            const resolvedOne = await instance.registerNewInstance('http://mydomain?fdc=app1');
            const resolvedTwo = await instance.registerNewInstance('http://mydomain?fdc=app2');
            const resolvedOrigin = await instance.registerNewInstance('http://mydomain?fdc=unknown');

            expect(resolvedOne.identifier.appId).toEqual('query-app-one@mock-app-directory');
            expect(resolvedTwo.identifier.appId).toEqual('query-app-two@mock-app-directory');
            expect(resolvedOrigin.identifier.appId).toEqual('origin-app@mock-app-directory');
        });

        it('should retain the best match when a less-specific or equal-specificity app appears later in the directory', async () => {
            const specificFirst = createWebAppDirectoryEntry(
                'specific-first',
                'http://mydomain/apps?fdc=app1',
                'Specific First',
            );
            const equalSecond = createWebAppDirectoryEntry(
                'equal-second',
                'http://mydomain/apps?theme=dark',
                'Equal Second',
            );
            const broaderLast = createWebAppDirectoryEntry('broader-last', 'http://mydomain', 'Broader Last');

            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([specificFirst, equalSecond, broaderLast]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);

            const resolvedVsBroader = await instance.registerNewInstance('http://mydomain/apps?fdc=app1');
            const resolvedTie = await instance.registerNewInstance('http://mydomain/apps?fdc=app1&theme=dark');

            expect(resolvedVsBroader.identifier.appId).toEqual('specific-first@mock-app-directory');
            expect(resolvedTie.identifier.appId).toEqual('specific-first@mock-app-directory');
        });

        it('should skip directory entries with unparseable URLs without breaking identity lookup', async () => {
            const firstValid = createWebAppDirectoryEntry('first-valid', 'http://mydomain', 'First Valid');
            const invalidEntry = createWebAppDirectoryEntry('invalid-entry', 'app.html', 'Invalid Entry');
            const secondValid = createWebAppDirectoryEntry('second-valid', 'http://mydomain?fdc=app2', 'Second Valid');

            mockedHelpers.setupFunction('getAppDirectoryApplications', () =>
                Promise.resolve([firstValid, invalidEntry, secondValid]),
            );

            const instance = createInstance([mockedAppDirectoryUrl]);

            const resolvedFirst = await instance.registerNewInstance('http://mydomain?fdc=unknown');
            const resolvedSecond = await instance.registerNewInstance('http://mydomain?fdc=app2');

            expect(resolvedFirst.identifier.appId).toEqual('first-valid@mock-app-directory');
            expect(resolvedSecond.identifier.appId).toEqual('second-valid@mock-app-directory');
        });
    });

    async function registerApp(
        instance: AppDirectory,
        app: AppDirectoryApplication,
        intent?: Intent,
        context?: Context[],
    ): Promise<void> {
        const newInstance = await instance.registerNewInstance((app.details as WebAppDetails).url);

        if (intent != null && context != null) {
            //want to store context in same format, no matter what type of context is passed
            context = context.map(item => ({
                type: item.type,
                name: item.name,
                id: item.id,
            }));

            await instance.registerIntentListener(newInstance.identifier, intent, context);
        }
    }

    async function wait(delay: number = 50): Promise<void> {
        return new Promise(resolve => {
            setTimeout(() => resolve(), delay);
        });
    }
});
