/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import { DESKTOP_AGENT_SESSION_STORAGE_KEY_PREFIX, DesktopAgentDetails, WebDesktopAgentType } from '@finos/fdc3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getDesktopAgentDetails,
    getDesktopAgentDetailsStorageKey,
    setDesktopAgentDetails,
} from './session-storage.helper.js';

describe('session-storage.helper', () => {
    const detailsForApp = (identityUrl: string): DesktopAgentDetails => ({
        agentType: WebDesktopAgentType.ProxyParent,
        identityUrl,
        actualUrl: identityUrl,
        appId: 'my-app-id',
        instanceId: 'instance-1',
        instanceUuid: 'uuid-1',
    });

    beforeEach(() => {
        window.sessionStorage.clear();
        window.name = 'test-window-name';
    });

    afterEach(() => {
        window.name = '';
    });

    it('should return undefined when no details have been persisted', () => {
        expect(getDesktopAgentDetails('https://my-app.com')).toBeUndefined();
    });

    it('should persist and retrieve details keyed by identityUrl', () => {
        const details = detailsForApp('https://my-app.com');
        setDesktopAgentDetails(details);

        expect(getDesktopAgentDetails('https://my-app.com')).toEqual(details);
        expect(getDesktopAgentDetails('https://other-app.com')).toBeUndefined();
    });

    it('should store records for multiple identity urls without collision', () => {
        const first = detailsForApp('https://app-one.com');
        const second = detailsForApp('https://app-two.com');

        setDesktopAgentDetails(first);
        setDesktopAgentDetails(second);

        expect(getDesktopAgentDetails('https://app-one.com')).toEqual(first);
        expect(getDesktopAgentDetails('https://app-two.com')).toEqual(second);
    });

    it('should store details under the standard key prefix scoped by window.name', () => {
        setDesktopAgentDetails(detailsForApp('https://my-app.com'));

        const raw = window.sessionStorage.getItem(`${DESKTOP_AGENT_SESSION_STORAGE_KEY_PREFIX}-test-window-name`);
        expect(raw).not.toBeNull();
        expect(JSON.parse(raw!)['https://my-app.com'].appId).toBe('my-app-id');
    });

    it('should assign a unique window.name when the browsing context is not named', () => {
        window.name = '';

        const key = getDesktopAgentDetailsStorageKey();

        expect(window.name).not.toBe('');
        expect(key).toBe(`${DESKTOP_AGENT_SESSION_STORAGE_KEY_PREFIX}-${window.name}`);
    });

    it('should not share details between browsing contexts with different names', () => {
        // Same-origin iframes share SessionStorage; scoping by window.name keeps their records apart.
        setDesktopAgentDetails(detailsForApp('https://my-app.com'));

        window.name = 'other-iframe';

        expect(getDesktopAgentDetails('https://my-app.com')).toBeUndefined();
    });

    it('should return undefined when stored data is corrupt', () => {
        window.sessionStorage.setItem(getDesktopAgentDetailsStorageKey(), '{ not json');
        expect(getDesktopAgentDetails('https://my-app.com')).toBeUndefined();
    });

    it('should return undefined when stored data is not an object', () => {
        window.sessionStorage.setItem(getDesktopAgentDetailsStorageKey(), '["not", "an", "object"]');
        expect(getDesktopAgentDetails('https://my-app.com')).toBeUndefined();
    });

    it('should not throw when sessionStorage is unavailable while persisting', () => {
        const setItemSpy = vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
            throw new Error('storage unavailable');
        });

        try {
            expect(() => setDesktopAgentDetails(detailsForApp('https://my-app.com'))).not.toThrow();
        } finally {
            setItemSpy.mockRestore();
        }
    });
});
