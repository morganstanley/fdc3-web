/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

import { DESKTOP_AGENT_SESSION_STORAGE_KEY_PREFIX, DesktopAgentDetails, SessionStorageFormat } from '@finos/fdc3';
import { generateUUID } from './uuid.helper.js';

/**
 * Helpers for persisting and retrieving `DesktopAgentDetails` records in SessionStorage as
 * described by steps 1.1 and 3 of the FDC3 Web Connection Protocol.
 *
 * SessionStorage is shared by same-origin iframes within a window, so (per the getAgent reference
 * "Persisted Connection Data" section) records are scoped to the browsing context by including
 * `window.name` in the storage key, assigning a UUID as the name if the context has none. Within
 * that key records are stored in `SessionStorageFormat`, keyed by the app's `identityUrl`.
 *
 * @see https://fdc3.finos.org/docs/api/specs/webConnectionProtocol
 * @see https://fdc3.finos.org/docs/api/ref/GetAgent#persisted-connection-data
 */

/**
 * Returns the SessionStorage key for this browsing context, naming the context with a UUID if it is
 * not already named. `window.name` is stable across same-origin navigations, so the key survives the
 * navigation/refresh events that persistence exists to handle.
 */
export function getDesktopAgentDetailsStorageKey(): string {
    if (!window.name) {
        window.name = generateUUID();
    }

    return `${DESKTOP_AGENT_SESSION_STORAGE_KEY_PREFIX}-${window.name}`;
}

function readStore(): SessionStorageFormat {
    try {
        const raw = window.sessionStorage.getItem(getDesktopAgentDetailsStorageKey());
        if (raw == null) {
            return {};
        }
        const parsed = JSON.parse(raw);
        return parsed != null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        // SessionStorage may be unavailable (e.g. sandboxed iframe) or contain corrupt data.
        return {};
    }
}

/**
 * Returns any previously persisted connection details for the supplied identity URL, or undefined
 * if none exist (i.e. this is the first connection attempt within this browsing context's lifetime).
 */
export function getDesktopAgentDetails(identityUrl: string): DesktopAgentDetails | undefined {
    return readStore()[identityUrl];
}

/**
 * Persists connection details for the supplied identity URL so that a subsequent navigation or
 * refresh event can reconnect to the same Desktop Agent and reclaim the same instanceId.
 */
export function setDesktopAgentDetails(details: DesktopAgentDetails): void {
    try {
        const store = readStore();
        store[details.identityUrl ?? details.actualUrl ?? window.location.href] = details;
        window.sessionStorage.setItem(getDesktopAgentDetailsStorageKey(), JSON.stringify(store));
    } catch {
        // SessionStorage may be unavailable; persistence is best-effort and its absence only means
        // that a future reconnection will be treated as a brand new connection.
    }
}
