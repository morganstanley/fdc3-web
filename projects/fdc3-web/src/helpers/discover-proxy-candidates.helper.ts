/* Morgan Stanley makes this available to you under the Apache License,
 * Version 2.0 (the "License"). You may obtain a copy of the License at
 *      http://www.apache.org/licenses/LICENSE-2.0.
 * See the NOTICE file distributed with this work for additional information
 * regarding copyright ownership. Unless required by applicable law or agreed
 * to in writing, software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
 * or implied. See the License for the specific language governing permissions
 * and limitations under the License. */

/**
 * Recursively locates all candidate 'parent' windows/frames that may host a Desktop Agent or Desktop
 * Agent Proxy (WCP step 1.2): `window.opener`, `window.parent`, and their openers/parents in turn.
 * Following the reference algorithm in the Web Connection Protocol specification, the starting
 * window is excluded and each candidate is only included (and traversed) once.
 */
export function discoverProxyCandidates(windowRef?: Window): Window[] {
    const startWindow = windowRef ?? window;
    const candidates: Window[] = [];

    addCandidates(startWindow, startWindow, candidates);

    return candidates;
}

function addCandidates(startWindow: Window, current: Window | null | undefined, candidates: Window[]): void {
    if (current == null) {
        return;
    }

    if (current !== startWindow) {
        if (candidates.includes(current)) {
            // already visited - stop to avoid duplicates and opener/parent cycles
            return;
        }
        candidates.push(current);
    }

    if (current.opener != null) {
        addCandidates(startWindow, current.opener, candidates);
    }

    if (current.parent != null && current.parent !== current) {
        addCandidates(startWindow, current.parent, candidates);
    }
}
