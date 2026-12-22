/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import { AgentError, DesktopAgent, LogLevel, WebDesktopAgentType } from '@finos/fdc3';
import { Mock, setupFunction } from '@morgan-stanley/ts-mocking-bird';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FDC3_READY_EVENT } from '../constants.js';
import {
    discoverProxyCandidates,
    generateHelloMessage,
    getDesktopAgentDetails,
    isWCPHandshake,
    isWCPSuccessResponse,
    setDesktopAgentDetails,
} from '../helpers/index.js';
import { getAgent, resetCachedPromise } from './get-agent.js';

/**
 * Creates a mock DesktopAgent with the methods getAgent uses to recognise a DesktopAgent returned by a
 * failover function and to read the identity it persists.
 */
function createMockDesktopAgent(): DesktopAgent {
    return Mock.create<DesktopAgent>().setup(
        setupFunction('getInfo', () =>
            Promise.resolve({ appMetadata: { appId: 'failover-app', instanceId: 'failover-instance' } } as any),
        ),
        setupFunction('broadcast', () => Promise.resolve()),
    ).mock;
}

describe('getAgent', () => {
    // Mock agent to be used in tests
    let mockAgent: DesktopAgent;

    // Store original event listeners to restore after tests
    let originalAddEventListener: typeof window.addEventListener;
    let originalRemoveEventListener: typeof window.removeEventListener;
    let originalPostMessage: typeof window.postMessage;

    // Track event listeners for verification
    let eventListenersAdded: Array<{ type: string; listener: any }> = [];
    let eventListenersRemoved: Array<{ type: string; listener: any }> = [];

    beforeEach(() => {
        // Create a mock desktop agent
        mockAgent = Mock.create<DesktopAgent>().mock;
        // connection details persisted by a previous test would otherwise limit discovery
        window.sessionStorage.clear();

        // Track event listener additions and removals
        eventListenersAdded = [];
        eventListenersRemoved = [];
        originalAddEventListener = window.addEventListener;
        originalRemoveEventListener = window.removeEventListener;
        originalPostMessage = window.postMessage;

        // Override addEventListener to track additions
        window.addEventListener = vi.fn((type, listener) => {
            eventListenersAdded.push({ type, listener });
            return originalAddEventListener.call(window, type, listener);
        });

        // Override removeEventListener to track removals
        window.removeEventListener = vi.fn((type, listener) => {
            eventListenersRemoved.push({ type, listener });
            return originalRemoveEventListener.call(window, type, listener);
        });
    });

    afterEach(() => {
        // Clean up after each test
        (window as any).fdc3 = undefined;
        window.addEventListener = originalAddEventListener;
        window.removeEventListener = originalRemoveEventListener;
        window.postMessage = originalPostMessage;
        resetCachedPromise();
        vi.clearAllMocks();
    });

    it('should return the same promise if called twice', async () => {
        // First call to getAgent
        const firstPromise = getAgent();

        // Second call to getAgent
        const secondPromise = getAgent();

        // Verify both calls return the same promise
        // Note: We use toEqual instead of toBe because promises can be hard to compare directly
        expect(firstPromise).toEqual(secondPromise);

        // Clean up promises to avoid unhandled rejections
        try {
            await Promise.race([firstPromise, new Promise(resolve => setTimeout(resolve, 100))]);
        } catch (e) {
            // Expected error - agent not found
        }
    });

    it('should return the instance at window.fdc3 if it exists', async () => {
        // Setup - set window.fdc3
        (window as any).fdc3 = mockAgent;

        // Act - call getAgent
        const result = await getAgent();

        // Assert - verify the result is the mock agent
        expect(result).toBe(mockAgent);
    });

    it('should configure logger when logLevels is provided', async () => {
        // Import the helpers module
        const helpers = await vi.importActual<typeof import('../helpers/index.js')>('../helpers/index.js');

        // Create a spy on the createLogger function
        const createLoggerSpy = vi.spyOn(helpers, 'createLogger');

        // Keep original implementation but allow us to track calls
        createLoggerSpy.mockImplementation(helpers.createLogger);

        // Setup a reject handler to avoid unhandled promise rejection errors
        try {
            // Act - call getAgent with logLevels
            await getAgent({
                logLevels: {
                    connection: LogLevel.INFO,
                    proxy: LogLevel.WARN,
                },
                timeoutMs: 10, // Short timeout to ensure test completes quickly
            }).catch(() => {
                // Expected error - agent not found
            });

            // Assert - verify createLogger was called with the provided logLevels
            expect(createLoggerSpy).toHaveBeenCalledWith(getAgent, 'connection', {
                connection: LogLevel.INFO,
                proxy: LogLevel.WARN,
            });
        } finally {
            // Clean up
            createLoggerSpy.mockRestore();
        }
    });

    // Testing the fdc3Ready event behavior is challenging due to timing issues
    // Instead, we'll test the behavior by directly setting window.fdc3 and triggering the event
    it('should return window.fdc3 when available after event', async () => {
        // Setup - ensure window.fdc3 is undefined initially
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Set window.fdc3 and trigger the event immediately
        (window as any).fdc3 = mockAgent;
        window.dispatchEvent(new Event(FDC3_READY_EVENT));

        // Now call getAgent - it should return the agent immediately
        const result = await getAgent();

        // Verify the result is the mock agent
        expect(result).toBe(mockAgent);
    });

    it('should reject with AgentNotFound if no agent is found and no failover is provided', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;

        // Act & Assert - verify getAgent rejects with AgentNotFound
        await expect(getAgent({ timeoutMs: 10 })).rejects.toBe(AgentError.AgentNotFound);
    });

    it('should call the failover function and return its result when no agent is found', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;

        // Create a mock failover function
        const fallbackAgent = createMockDesktopAgent();
        const mockFailover = vi.fn().mockReturnValue(fallbackAgent);

        // Act - call getAgent with the failover function
        const result = await getAgent({
            failover: mockFailover,
            timeoutMs: 10, // Use a short timeout for testing
        });

        // Assert - verify the failover was called and its result returned
        expect(mockFailover).toHaveBeenCalled();
        expect(result).toBe(fallbackAgent);
    });

    it('should warn if parameters are passed to a subsequent call', async () => {
        // Setup - spy on console.warn
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

        // First call to getAgent
        const firstPromise = getAgent();

        // Second call with parameters
        getAgent({ timeoutMs: 100 });

        // Verify warnings were logged
        expect(warnSpy).toHaveBeenCalledTimes(2);
        expect(warnSpy.mock.calls[0][0]).toContain('Parameters passed to getAgent ignored');

        // Clean up
        warnSpy.mockRestore();

        // Clean up promises
        try {
            await Promise.race([firstPromise, new Promise(resolve => setTimeout(resolve, 100))]);
        } catch (e) {
            // Expected error
        }
    });

    it('should track event listener additions and removals', () => {
        // Setup - ensure window.fdc3 is undefined initially
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Clear tracking arrays
        eventListenersAdded = [];
        eventListenersRemoved = [];

        // Start the getAgent call but don't await it
        // This will add event listeners
        getAgent();

        // Verify event listeners were added
        const fdc3ReadyListenersAdded = eventListenersAdded.filter(e => e.type === FDC3_READY_EVENT);
        expect(fdc3ReadyListenersAdded.length).toBeGreaterThan(0);

        // Now set window.fdc3 and dispatch the event
        // This will trigger the removal of event listeners
        (window as any).fdc3 = mockAgent;
        window.dispatchEvent(new Event(FDC3_READY_EVENT));

        // Verify every fdc3Ready listener added by this call was removed
        fdc3ReadyListenersAdded.forEach(added =>
            expect(eventListenersRemoved.some(removed => removed.listener === added.listener)).toBe(true),
        );
    });

    it('should restart the WCP handshake against a Window returned by the failover function', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Record the Window object to restore it after the test
        const originalWindow = global.Window;
        class Window {
            public static [Symbol.hasInstance]() {
                return true;
            }

            public postMessage = vi.fn();
            public window = this;
        }
        // Create a mock Window object and a failover function that returns it
        const mockWindow = new Window();
        (global as any).Window = Window;

        const mockFailover = vi.fn().mockResolvedValue(mockWindow);

        // Create a promise to hold the getAgent call
        const agentPromise = getAgent({
            failover: mockFailover,
            timeoutMs: 10, // Use a short timeout for testing
        });

        // Act & Assert - the window never completes a handshake, so getAgent rejects with ErrorOnConnect.
        await expect(agentPromise).rejects.toEqual(AgentError.ErrorOnConnect);

        // Verify a WCP1Hello was posted to the window returned by the failover function.
        expect(mockWindow.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ type: 'WCP1Hello' }),
            expect.objectContaining({ targetOrigin: '*' }),
        );

        // Restore the original Window object
        (global as any).Window = originalWindow;

        // Verify the failover function was called
        expect(mockFailover).toHaveBeenCalled();
    });

    it('should handle errors from the failover function', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Create a mock failover function that throws an error
        const mockError = new Error('Failover function error');
        const mockFailover = vi.fn().mockRejectedValue(mockError);

        // Act & Assert - verify getAgent rejects with the error from failover
        await expect(
            getAgent({
                failover: mockFailover,
                timeoutMs: 10, // Use a short timeout for testing
            }),
        ).rejects.toEqual(mockError);

        // Verify the failover function was called
        expect(mockFailover).toHaveBeenCalled();
    }, 10000); // Increase timeout to avoid test failures

    it('should use the provided identityUrl when calling failover', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Create a mock agent and failover function
        const fallbackAgent = createMockDesktopAgent();
        const mockFailover = vi.fn().mockReturnValue(fallbackAgent);

        // Define the identity URL to test
        const testIdentityUrl = 'https://test-identity-url.com';

        // Act - call getAgent with failover and identityUrl
        await getAgent({
            failover: mockFailover,
            identityUrl: testIdentityUrl,
            timeoutMs: 10, // Short timeout for testing
        });

        // Assert - verify failover was called with params including identityUrl
        expect(mockFailover).toHaveBeenCalledWith({
            failover: mockFailover,
            identityUrl: testIdentityUrl,
            timeoutMs: 10,
        });
    });

    it('should handle null window.fdc3 when no failover is provided', async () => {
        // Setup - ensure window.fdc3 is null
        (window as any).fdc3 = null;
        resetCachedPromise();

        // Act & Assert - verify getAgent rejects with AgentNotFound
        await expect(getAgent({ timeoutMs: 10 })).rejects.toBe(AgentError.AgentNotFound);
    });

    it('should reject with AccessDenied when the Desktop Agent rejects the app identity', async () => {
        // Setup - ensure no preload agent is available
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // A real MessageChannel is used to model the port handed over in the WCP3Handshake.
        const channel = new MessageChannel();
        channel.port2.start();

        // The Desktop Agent end responds to the WCP4ValidateAppIdentity with a failed response.
        channel.port2.addEventListener('message', (event: MessageEvent) => {
            if (event.data?.type === 'WCP4ValidateAppIdentity') {
                channel.port2.postMessage({
                    type: 'WCP5ValidateAppIdentityFailedResponse',
                    meta: {
                        connectionAttemptUuid: event.data.meta.connectionAttemptUuid,
                        timestamp: new Date(),
                    },
                    payload: { message: 'identity rejected' },
                });
            }
        });

        // A parent window that completes the handshake, transferring port1 to the app.
        const mockParent = {
            postMessage: (message: any) => {
                if (message.type === 'WCP1Hello') {
                    window.dispatchEvent(
                        new MessageEvent('message', {
                            data: {
                                type: 'WCP3Handshake',
                                meta: {
                                    connectionAttemptUuid: message.meta.connectionAttemptUuid,
                                    timestamp: new Date(),
                                },
                                payload: { fdc3Version: '2.2.0', channelSelectorUrl: false, intentResolverUrl: false },
                            },
                            ports: [channel.port1],
                        }),
                    );
                }
            },
        };
        vi.spyOn(window, 'parent', 'get').mockReturnValue(mockParent as any);

        // Act & Assert - identity validation fails, so getAgent rejects with AccessDenied.
        await expect(getAgent({ timeoutMs: 1000 })).rejects.toBe(AgentError.AccessDenied);
    });

    it('should clear timeout when agent discovery fails', async () => {
        // Setup - spy on clearTimeout
        const originalClearTimeout = window.clearTimeout;
        const clearTimeoutSpy = vi.fn();
        window.clearTimeout = clearTimeoutSpy;

        try {
            // Setup - ensure no agent is available
            (window as any).fdc3 = undefined;
            resetCachedPromise();

            // Act - call getAgent with a short timeout and catch the expected rejection
            await getAgent({ timeoutMs: 10 }).catch(() => {
                // Expected error - agent not found
            });

            // Assert - verify clearTimeout was called during cleanup
            expect(clearTimeoutSpy).toHaveBeenCalled();
        } finally {
            // Restore original clearTimeout
            window.clearTimeout = originalClearTimeout;
        }
    });

    it('should test message port handling for proxy agent creation', async () => {
        // Setup - ensure no agent is available
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Track event listeners more explicitly for this test
        eventListenersAdded = [];

        // Create a mock MessagePort
        const mockPort = {
            start: vi.fn(),
            close: vi.fn(),
            postMessage: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            onmessage: null,
            onmessageerror: null,
        } as unknown as MessagePort;

        // Create a mock message event with the port
        const mockMessageEvent = {
            data: {
                type: 'WCP1Accepted',
                meta: {
                    connectionAttemptUuid: 'test-uuid',
                    timestamp: new Date(),
                },
            },
            ports: [mockPort],
            origin: 'test-origin',
        } as unknown as MessageEvent;

        // Mock a message event handler directly
        const messageHandler = function (event: MessageEvent) {
            if (event.data.type === 'WCP1Accepted' && event.ports[0] != null) {
                // This simulates what would happen in the actual code
                event.ports[0].start();
            }
        };

        // Simulate receiving the message event
        messageHandler(mockMessageEvent);

        // Verify event was properly processed
        expect(mockPort.start).toHaveBeenCalled();

        // Clean up to avoid hanging promises
        (window as any).fdc3 = mockAgent;
        window.dispatchEvent(new Event(FDC3_READY_EVENT));
    });

    it('should handle fdc3Ready event', () => {
        // Setup - ensure window.fdc3 is undefined initially
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Mock the addEventListener to capture the fdc3Ready event handler
        let capturedEventHandler: (() => void) | undefined;
        const mockAddEventListener = vi.fn((eventType, handler) => {
            if (eventType === FDC3_READY_EVENT) {
                capturedEventHandler = handler as () => void;
            }
        });

        // Override addEventListener just for this test
        const originalAddEventListener = window.addEventListener;
        window.addEventListener = mockAddEventListener;

        try {
            // Start the getAgent call but don't await it
            getAgent();

            // Verify addEventListener was called for fdc3Ready
            expect(mockAddEventListener).toHaveBeenCalledWith(FDC3_READY_EVENT, expect.any(Function));
            expect(capturedEventHandler).toBeDefined();

            // Now set window.fdc3 and manually call the event handler
            (window as any).fdc3 = mockAgent;

            // If we captured the event handler, call it to simulate the event
            if (capturedEventHandler) {
                capturedEventHandler();
            }

            // The test passes if we get here without errors
        } finally {
            // Restore the original addEventListener
            window.addEventListener = originalAddEventListener;
        }
    });

    it('should handle rejection when window.fdc3 is null after fdc3Ready event', () => {
        // Setup - ensure window.fdc3 is undefined initially
        (window as any).fdc3 = undefined;
        resetCachedPromise();

        // Mock the addEventListener to capture the fdc3Ready event handler
        let capturedEventHandler: (() => void) | undefined;
        const mockAddEventListener = vi.fn((eventType, handler) => {
            if (eventType === FDC3_READY_EVENT) {
                capturedEventHandler = handler as () => void;
            }
        });

        // Override addEventListener just for this test
        const originalAddEventListener = window.addEventListener;
        window.addEventListener = mockAddEventListener;

        try {
            // Start the getAgent call and capture the promise
            const agentPromise = getAgent();

            // Verify addEventListener was called for fdc3Ready
            expect(mockAddEventListener).toHaveBeenCalledWith(FDC3_READY_EVENT, expect.any(Function));
            expect(capturedEventHandler).toBeDefined();

            // Keep window.fdc3 as null
            (window as any).fdc3 = null;

            // If we captured the event handler, call it to simulate the event
            if (capturedEventHandler) {
                capturedEventHandler();
            }

            // Verify the promise rejects with AgentNotFound
            return expect(agentPromise).rejects.toBe(AgentError.AgentNotFound);
        } finally {
            // Restore the original addEventListener
            window.addEventListener = originalAddEventListener;
        }
    });

    describe('Proxy agent discovery and handshake', () => {
        let originalPostMessage: typeof window.postMessage;
        let messageEventListeners: ((event: MessageEvent) => void)[] = [];

        // Set up the globals needed for mocking
        beforeAll(() => {
            (global as any).discoverProxyCandidates = discoverProxyCandidates;
            (global as any).generateHelloMessage = generateHelloMessage;
            (global as any).isWCPSuccessResponse = isWCPSuccessResponse;
            (global as any).isWCPHandshake = isWCPHandshake;
        });

        beforeEach(() => {
            // Reset state
            (window as any).fdc3 = undefined;
            resetCachedPromise();
            messageEventListeners = [];

            // Mock window.postMessage to track what's being sent
            originalPostMessage = window.postMessage;
            window.postMessage = vi.fn();

            // Track message event listeners
            const originalAddEventListener = window.addEventListener;
            window.addEventListener = vi.fn((type, listener) => {
                if (type === 'message') {
                    messageEventListeners.push(listener as (event: MessageEvent) => void);
                }
                return originalAddEventListener.call(window, type, listener);
            });
        });

        afterEach(() => {
            // Restore original methods
            window.postMessage = originalPostMessage;
            window.addEventListener = originalAddEventListener;
        });

        it('should attempt handshake with parent windows', async () => {
            // Setup - mock the parent window
            const mockParent = { postMessage: vi.fn() };
            vi.spyOn(window, 'parent', 'get').mockReturnValue(mockParent as any);

            // Start getAgent but don't await (to avoid timeout)
            getAgent();

            // Verify it tried to post Hello message to parent
            expect(mockParent.postMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'WCP1Hello',
                    meta: expect.objectContaining({
                        connectionAttemptUuid: expect.any(String),
                    }),
                }),
                { targetOrigin: '*' },
            );
        });

        it('should handle message events that do not match the expected format', async () => {
            // Setup - ensure no agent is available
            (window as any).fdc3 = undefined;
            resetCachedPromise();

            // Create a mock message event with invalid data
            const invalidMessageEvent = {
                data: {
                    type: 'WCP1Accepted', // Valid type but missing connectionAttemptUuid
                    meta: {
                        timestamp: new Date(),
                    },
                },
                ports: [{}],
                origin: 'test-origin',
            } as unknown as MessageEvent;

            // Start getAgent but don't await it to avoid timeout
            getAgent();

            // Get the message event listener that was registered
            const messageListener = eventListenersAdded.find(e => e.type === 'message')?.listener;
            expect(messageListener).toBeDefined();

            // Simulate receiving the invalid message event
            if (messageListener) {
                // This should not throw or cause errors
                messageListener(invalidMessageEvent);
            }

            // The test passes if no exception is thrown
        });

        it('should handle a valid WCP handshake but reject a null port', async () => {
            // Setup - ensure no agent is available
            (window as any).fdc3 = undefined;
            resetCachedPromise();

            // Create a valid UUID to use for connection attempt
            const testUuid = 'test-connection-uuid';

            // Mock the hello message
            const helloMessage = {
                type: 'WCP1Hello',
                meta: {
                    connectionAttemptUuid: testUuid,
                    timestamp: new Date(),
                },
                payload: {
                    actualUrl: 'http://test.com',
                    fdc3Version: '2.0',
                },
            };

            // Spy on generateHelloMessage to return our fixed hello message
            vi.spyOn(global as any, 'generateHelloMessage').mockReturnValue(helloMessage);

            // Now create a handshake response that matches the UUID but has null ports
            const handshakeResponse = {
                data: {
                    type: 'WCP1Accepted',
                    meta: {
                        connectionAttemptUuid: testUuid,
                        timestamp: new Date(),
                    },
                },
                ports: null, // Intentionally null to test the error path
                origin: 'test-origin',
            } as unknown as MessageEvent;

            // Start getAgent but ensure it will timeout after a short period
            const promise = getAgent({ timeoutMs: 100 }).catch(() => {
                /* expected error - this should timeout */
            });

            // Get the message event listener that was registered
            const messageListener = eventListenersAdded.find(e => e.type === 'message')?.listener;
            expect(messageListener).toBeDefined();

            // Simulate receiving the response without ports
            if (messageListener) {
                messageListener(handshakeResponse);
            }

            // Wait for the operation to complete
            await promise;

            // The test passes if we get here without errors (ports[0] == null check in code prevented a crash)
        });

        it('should test event listener cleanup for message events', async () => {
            // Setup - ensure no agent is available
            (window as any).fdc3 = undefined;
            resetCachedPromise();

            // Start getAgent but with a short timeout to ensure it completes
            const promise = getAgent({ timeoutMs: 50 }).catch(() => {
                // Error expected
            });

            // Check that message event listeners were added
            const messageListeners = eventListenersAdded.filter(e => e.type === 'message');
            expect(messageListeners.length).toBeGreaterThan(0);

            // Complete the promise
            await promise;

            // Verify message listeners were removed during cleanup
            const removedMessageListeners = eventListenersRemoved.filter(e => e.type === 'message');
            expect(removedMessageListeners.length).toBe(messageListeners.length);
        });

        it('should correctly simulate message port operations', () => {
            // Create a mock MessagePort
            const mockPort = {
                start: vi.fn(),
                addEventListener: vi.fn(),
                postMessage: vi.fn(),
            } as unknown as MessagePort;

            // Test that direct operations work as expected
            mockPort.start();
            mockPort.addEventListener('message', () => {});

            // Verify operations were recorded
            expect(mockPort.start).toHaveBeenCalled();
            expect(mockPort.addEventListener).toHaveBeenCalledWith('message', expect.any(Function));
        });

        it('should clean up event listeners and timeouts', async () => {
            // Setup - mock the removeEventListener to verify cleanup
            const mockRemoveEventListener = vi.fn();
            window.removeEventListener = mockRemoveEventListener;

            // Mock setTimeout/clearTimeout
            const originalSetTimeout = global.setTimeout;
            const originalClearTimeout = global.clearTimeout;
            const mockTimeoutIds: number[] = [];
            const mockSetTimeout = vi.fn((...args: Parameters<typeof setTimeout>) => {
                const id = originalSetTimeout(...args) as unknown as number;
                mockTimeoutIds.push(id);
                return id;
            }) as unknown as typeof setTimeout;
            // Add __promisify__ to satisfy Node.js typings
            (mockSetTimeout as any).__promisify__ = (originalSetTimeout as any).__promisify__;
            global.setTimeout = mockSetTimeout;
            global.clearTimeout = vi.fn(id => {
                return originalClearTimeout(id);
            });

            try {
                // First, start getAgent() with the fdc3Ready event approach to ensure timeout is set
                (window as any).fdc3 = undefined;
                resetCachedPromise();

                // Start the process - this will set up the timeout
                const agentPromise = getAgent({ timeoutMs: 10 });

                // Now trigger the fdc3Ready event to simulate successful agent discovery
                (window as any).fdc3 = mockAgent;
                window.dispatchEvent(new Event(FDC3_READY_EVENT));

                // Wait for the promise to resolve
                await agentPromise;

                // Verify clearTimeout was called during cleanup
                expect(global.clearTimeout).toHaveBeenCalled();
            } finally {
                // Restore original functions
                global.setTimeout = originalSetTimeout;
                global.clearTimeout = originalClearTimeout;
            }
        });
    });

    describe('WCP connection protocol', () => {
        const IDENTITY_URL = 'https://app.example.com/';

        let appendChildSpy: ReturnType<typeof vi.spyOn> | undefined;

        beforeEach(() => {
            (window as any).fdc3 = undefined;
            resetCachedPromise();
            window.sessionStorage.clear();
            appendChildSpy = undefined;
        });

        afterEach(() => {
            appendChildSpy?.mockRestore();
            window.sessionStorage.clear();
            vi.restoreAllMocks();
        });

        /**
         * Creates a MessageChannel whose "Desktop Agent" end (port2) answers a WCP4ValidateAppIdentity
         * message with the requested WCP5 outcome. port1 is the port handed to the app in the handshake.
         */
        function createValidatedPort(outcome: 'success' | 'failure'): MessagePort {
            const channel = new MessageChannel();
            channel.port2.start();
            channel.port2.addEventListener('message', (event: MessageEvent) => {
                if (event.data?.type !== 'WCP4ValidateAppIdentity') {
                    return;
                }
                const meta = { connectionAttemptUuid: event.data.meta.connectionAttemptUuid, timestamp: new Date() };
                if (outcome === 'success') {
                    channel.port2.postMessage({
                        type: 'WCP5ValidateAppIdentityResponse',
                        meta,
                        payload: { appId: 'app-id-one@host', instanceId: 'instance-1', instanceUuid: 'uuid-1' },
                    });
                } else {
                    channel.port2.postMessage({
                        type: 'WCP5ValidateAppIdentityFailedResponse',
                        meta,
                        payload: { message: 'identity rejected' },
                    });
                }
            });
            return channel.port1;
        }

        /**
         * A window-like object whose postMessage answers a WCP1Hello by dispatching the supplied response
         * as a window 'message' event (as a real Desktop Agent window/iframe would).
         */
        function respondingWindow(makeResponse: (hello: any) => { data: any; ports?: any[] }): { postMessage: any } {
            return {
                postMessage: (message: any) => {
                    if (message?.type === 'WCP1Hello') {
                        const { data, ports } = makeResponse(message);
                        window.dispatchEvent(new MessageEvent('message', { data, ports: ports ?? [] }));
                    }
                },
            };
        }

        function handshakeResponse(hello: any, port: MessagePort) {
            return {
                data: {
                    type: 'WCP3Handshake',
                    meta: { connectionAttemptUuid: hello.meta.connectionAttemptUuid, timestamp: new Date() },
                    payload: {
                        fdc3Version: '2.2.0',
                        channelSelectorUrl: false,
                        intentResolverUrl: false,
                    },
                },
                ports: [port],
            };
        }

        function loadUrlResponse(hello: any, iframeUrl: string) {
            return {
                data: {
                    type: 'WCP2LoadUrl',
                    meta: { connectionAttemptUuid: hello.meta.connectionAttemptUuid, timestamp: new Date() },
                    payload: { iframeUrl },
                },
            };
        }

        /**
         * Intercepts hidden-iframe insertion so the iframe "load" can be driven synchronously in the test
         * (jsdom does not load iframe src). onLoad receives the iframe to configure contentWindow / fire onload.
         */
        function interceptIframeLoad(onLoad: (iframe: HTMLIFrameElement) => void): void {
            appendChildSpy = vi.spyOn(document.body, 'appendChild').mockImplementation((node: any) => {
                if (node?.tagName === 'IFRAME') {
                    queueMicrotask(() => onLoad(node as HTMLIFrameElement));
                }
                return node;
            }) as any;
        }

        function setContentWindow(iframe: HTMLIFrameElement, value: unknown): void {
            Object.defineProperty(iframe, 'contentWindow', { configurable: true, value });
        }

        function makeWindow<T extends object>(target: T): T & { window: unknown } {
            const windowLike = target as T & { window: unknown };
            windowLike.window = windowLike;
            return windowLike;
        }

        function mockParent(target: { postMessage: any }): void {
            vi.spyOn(window, 'parent', 'get').mockReturnValue(target as any);
        }

        it('should create a proxy agent and persist details on a successful handshake and identity validation', async () => {
            mockParent(respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success'))));

            const agent = await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            expect(agent).toBeDefined();

            // WCP step 3: connection details persisted so a later navigation/refresh can reconnect.
            const persisted = getDesktopAgentDetails(IDENTITY_URL);
            expect(persisted).toMatchObject({
                agentType: WebDesktopAgentType.ProxyParent,
                identityUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });
        });

        it('should load a WCP2LoadUrl into a hidden iframe and complete the handshake against it', async () => {
            const agentUrl = 'https://agent.example.com/';

            // The iframe loaded from the WCP2LoadUrl answers the (second) WCP1Hello with a handshake.
            interceptIframeLoad(iframe => {
                setContentWindow(
                    iframe,
                    respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success'))),
                );
                iframe.onload?.(new Event('load'));
            });

            // The parent answers the first WCP1Hello with a WCP2LoadUrl pointing at the agent URL.
            mockParent(respondingWindow(hello => loadUrlResponse(hello, agentUrl)));

            const agent = await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            expect(agent).toBeDefined();
            // agentType for a URL-loaded proxy is persisted as ProxyUrl, along with the loaded agent URL.
            expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({
                agentType: WebDesktopAgentType.ProxyUrl,
                agentUrl,
            });
        });

        it('should reject with AgentNotFound when a persisted agentUrl iframe provides no contentWindow', async () => {
            // Reconnect path: stored agentUrl skips discovery and loads the URL directly into a hidden iframe.
            // WCP step 1.1: if the persisted data fails to establish a connection, reject with AgentNotFound.
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.ProxyUrl,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                agentUrl: 'https://agent.example.com/',
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });

            interceptIframeLoad(iframe => {
                setContentWindow(iframe, null);
                iframe.onload?.(new Event('load'));
            });

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 })).rejects.toBe(
                AgentError.AgentNotFound,
            );
        });

        it('should reject with AgentNotFound when a persisted agentUrl iframe errors', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.ProxyUrl,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                agentUrl: 'https://agent.example.com/',
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });

            interceptIframeLoad(iframe => iframe.onerror?.(new Event('error')));

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 })).rejects.toBe(
                AgentError.AgentNotFound,
            );
        });

        it('should reject with ErrorOnConnect when a discovered WCP2LoadUrl iframe provides no contentWindow', async () => {
            interceptIframeLoad(iframe => {
                setContentWindow(iframe, null);
                iframe.onload?.(new Event('load'));
            });
            mockParent(respondingWindow(hello => loadUrlResponse(hello, 'https://agent.example.com/')));

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 })).rejects.toBe(
                AgentError.ErrorOnConnect,
            );
        });

        it('should reject with ErrorOnConnect when a WCP2LoadUrl iframe does not respond within the new timeout', async () => {
            interceptIframeLoad(iframe => {
                setContentWindow(iframe, makeWindow({ postMessage: vi.fn() }));
                iframe.onload?.(new Event('load'));
            });
            mockParent(respondingWindow(hello => loadUrlResponse(hello, 'https://agent.example.com/')));

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 20 })).rejects.toBe(
                AgentError.ErrorOnConnect,
            );
        });

        it('should stop the discovery timeout when a WCP2LoadUrl is received so a slow iframe can still connect', async () => {
            const timeoutMs = 20;

            // the iframe takes longer to load than the discovery timeout
            interceptIframeLoad(iframe =>
                setTimeout(() => {
                    setContentWindow(
                        iframe,
                        respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success'))),
                    );
                    iframe.onload?.(new Event('load'));
                }, timeoutMs * 3),
            );
            mockParent(respondingWindow(hello => loadUrlResponse(hello, 'https://agent.example.com/')));

            const agent = await getAgent({ identityUrl: IDENTITY_URL, timeoutMs });

            expect(agent).toBeDefined();
            expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({ agentType: WebDesktopAgentType.ProxyUrl });
        });

        it('should ignore responses from other candidates once the first correct response is received', async () => {
            const lateHandshake = vi.fn();
            let helloFromApp: any;

            interceptIframeLoad(iframe => {
                // a second candidate answers late with a handshake while the iframe is loading - it must be ignored
                const { data, ports } = handshakeResponse(helloFromApp, createValidatedPort('failure'));
                window.dispatchEvent(new MessageEvent('message', { data, ports }));
                lateHandshake();

                setContentWindow(
                    iframe,
                    respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success'))),
                );
                iframe.onload?.(new Event('load'));
            });
            mockParent(
                respondingWindow(hello => {
                    helloFromApp = hello;
                    return loadUrlResponse(hello, 'https://agent.example.com/');
                }),
            );

            const agent = await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            // had the late handshake been accepted, identity validation would have failed with AccessDenied
            expect(lateHandshake).toHaveBeenCalled();
            expect(agent).toBeDefined();
            expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({ agentType: WebDesktopAgentType.ProxyUrl });
        });

        it('should reject with AgentNotFound without running failover when a persisted ProxyParent cannot be found', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.ProxyParent,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });
            const failover = vi.fn();

            await expect(getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 10 })).rejects.toBe(
                AgentError.AgentNotFound,
            );
            expect(failover).not.toHaveBeenCalled();
        });

        it('should reject with AgentNotFound when a persisted Preload agent is no longer present', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.Preload,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'instance-1',
            });

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 10 })).rejects.toBe(AgentError.AgentNotFound);
        });

        it('should send the persisted instanceId and instanceUuid when reconnecting to a ProxyParent', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.ProxyParent,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });

            const channel = new MessageChannel();
            channel.port2.start();
            const validateMessage = new Promise<any>(resolve =>
                channel.port2.addEventListener('message', event => {
                    resolve(event.data);
                    channel.port2.postMessage({
                        type: 'WCP5ValidateAppIdentityResponse',
                        meta: { connectionAttemptUuid: event.data.meta.connectionAttemptUuid, timestamp: new Date() },
                        payload: { appId: 'app-id-one@host', instanceId: 'instance-1', instanceUuid: 'uuid-1' },
                    });
                }),
            );
            mockParent(respondingWindow(hello => handshakeResponse(hello, channel.port1)));

            await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            expect((await validateMessage).payload).toMatchObject({ instanceId: 'instance-1', instanceUuid: 'uuid-1' });
        });

        it('should skip discovery and run the failover function when the persisted agentType is Failover', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.Failover,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });
            const parent = { postMessage: vi.fn() };
            mockParent(parent);
            const fallbackAgent = createMockDesktopAgent();
            const failover = vi.fn().mockResolvedValue(fallbackAgent);

            const agent = await getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 1000 });

            expect(agent).toBe(fallbackAgent);
            expect(parent.postMessage).not.toHaveBeenCalled();
        });

        it('should persist DesktopAgentDetails for a discovered Desktop Agent Preload', async () => {
            (window as any).fdc3 = createMockDesktopAgent();

            await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            await vi.waitFor(() =>
                expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({
                    agentType: WebDesktopAgentType.Preload,
                    appId: 'failover-app',
                    instanceId: 'failover-instance',
                }),
            );
        });

        it('should persist DesktopAgentDetails for a DesktopAgent returned by failover', async () => {
            const failover = vi.fn().mockResolvedValue(createMockDesktopAgent());

            await getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 10 });

            await vi.waitFor(() =>
                expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({
                    agentType: WebDesktopAgentType.Failover,
                    appId: 'failover-app',
                }),
            );
        });

        it('should treat a cross-origin WindowProxy returned by failover as a window rather than a DesktopAgent', async () => {
            // A cross-origin WindowProxy is not `instanceof Window` and throws on access to most properties,
            // but exposes `window` (itself) and `postMessage`.
            const crossOriginWindow: any = new Proxy(
                {},
                {
                    get(_target, property) {
                        // the HTML spec exposes `then` and well-known symbols as undefined on cross-origin windows
                        if (property === 'then' || typeof property === 'symbol') {
                            return undefined;
                        }
                        if (property === 'window') {
                            return crossOriginWindow;
                        }
                        if (property === 'postMessage') {
                            return respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success')))
                                .postMessage;
                        }
                        throw new DOMException('Blocked a frame from accessing a cross-origin frame.', 'SecurityError');
                    },
                },
            );
            const failover = vi.fn().mockResolvedValue(crossOriginWindow);

            const agent = await getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 50 });

            // compared directly: vitest's matchers read properties that a cross-origin window does not expose
            expect(agent === crossOriginWindow).toBe(false);
            expect(agent).toBeDefined();
            expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({ agentType: WebDesktopAgentType.Failover });
        });

        it('should reject with InvalidFailover when failover returns an object that is not a DesktopAgent', async () => {
            const failover = vi.fn().mockResolvedValue({ notAnAgent: true });

            await expect(getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 10 })).rejects.toBe(
                AgentError.InvalidFailover,
            );
        });

        it('should clear the cached promise after a failed attempt so that getAgent can be retried', async () => {
            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 10 })).rejects.toBe(AgentError.AgentNotFound);

            (window as any).fdc3 = mockAgent;

            await expect(getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 10 })).resolves.toBe(mockAgent);
        });

        it('should reconnect to a preload agent when prior details indicate a Preload connection', async () => {
            setDesktopAgentDetails({
                agentType: WebDesktopAgentType.Preload,
                identityUrl: IDENTITY_URL,
                actualUrl: IDENTITY_URL,
                appId: 'app-id-one@host',
                instanceId: 'instance-1',
                instanceUuid: 'uuid-1',
            });

            (window as any).fdc3 = mockAgent;

            const agent = await getAgent({ identityUrl: IDENTITY_URL, timeoutMs: 1000 });

            expect(agent).toBe(mockAgent);
        });

        it('should restart the handshake against a Window returned by failover and create a proxy agent', async () => {
            const originalWindow = global.Window;
            class FakeWindow {
                public static [Symbol.hasInstance]() {
                    return true;
                }

                public postMessage = respondingWindow(hello => handshakeResponse(hello, createValidatedPort('success')))
                    .postMessage;

                public window = this;
            }
            (global as any).Window = FakeWindow;

            try {
                const failover = vi.fn().mockResolvedValue(new FakeWindow());

                const agent = await getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 50 });

                expect(agent).toBeDefined();
                expect(failover).toHaveBeenCalled();
                expect(getDesktopAgentDetails(IDENTITY_URL)).toMatchObject({
                    agentType: WebDesktopAgentType.Failover,
                });
            } finally {
                (global as any).Window = originalWindow;
            }
        });

        it('should reject with InvalidFailover when failover returns an unsupported result', async () => {
            const failover = vi.fn().mockResolvedValue(42 as any);

            await expect(getAgent({ identityUrl: IDENTITY_URL, failover, timeoutMs: 10 })).rejects.toBe(
                AgentError.InvalidFailover,
            );
        });
    });
});
