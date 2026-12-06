(() => {
	"use strict";

	const SOURCE_TEXT = "Gulf of America";
	const REPLACEMENT_TEXT = "Gulf of North America";
	const PROCESSED_FLAG = Symbol.for("gulfOfNorthAmerica.processed");

	const replaceText = (text) => {
		if (typeof text !== "string") return text;
		return text
			.replaceAll(`(${SOURCE_TEXT})`, "")
			.replaceAll(SOURCE_TEXT, REPLACEMENT_TEXT);
	};

	// Patch JSON responses without relying on Google or Closure minified names.
	try {
		const originalJsonParse = JSON.parse;
		if (typeof originalJsonParse === "function" && !JSON.parse[PROCESSED_FLAG]) {
			const patchedJsonParse = function (text, reviver) {
				return originalJsonParse(replaceText(text), reviver);
			};
			patchedJsonParse[PROCESSED_FLAG] = true;
			JSON.parse = patchedJsonParse;
		}
	} catch (_) {}

	const replaceInTextNodes = (root) => {
		if (!root || typeof root.ownerDocument?.createTreeWalker !== "function") return;

		const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let node = walker.currentNode;
		while (node) {
			const replacement = replaceText(node.nodeValue);
			if (replacement !== node.nodeValue) node.nodeValue = replacement;
			node = walker.nextNode();
		}
	};

	const startDomReplacement = () => {
		if (document.documentElement) replaceInTextNodes(document.body);

		const observer = new MutationObserver((mutations) => {
			for (const mutation of mutations) {
				for (const node of mutation.addedNodes) {
					if (node.nodeType === Node.TEXT_NODE) {
						const replacement = replaceText(node.nodeValue);
						if (replacement !== node.nodeValue) node.nodeValue = replacement;
					} else if (node.nodeType === Node.ELEMENT_NODE) {
						replaceInTextNodes(node);
					}
				}
				if (mutation.type === "characterData") {
					const replacement = replaceText(mutation.target.nodeValue);
					if (replacement !== mutation.target.nodeValue) {
						mutation.target.nodeValue = replacement;
					}
				}
			}
		});

		if (document.documentElement) {
			observer.observe(document.documentElement, {
				childList: true,
				subtree: true,
				characterData: true
			});
		}
	};

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", startDomReplacement, { once: true });
	} else {
		startDomReplacement();
	}

	const isAsciiLetter = (code) => (
		(code >= 65 && code <= 90) ||
		(code >= 97 && code <= 122)
	);

	const patchLabelBytes = (bytes) => {
		if (!(bytes instanceof Uint8Array)) return;

		const source = [...SOURCE_TEXT].map((char) => char.charCodeAt(0));
		const replacement = [...REPLACEMENT_TEXT].map((char) => char.charCodeAt(0));

		for (let start = 0; start < bytes.length - source.length + 1; start++) {
			let sourceIndex = 0;
			let offset = 0;

			while (sourceIndex < source.length) {
				const sourceByte = source[sourceIndex];
				const labelByte = bytes[start + offset];
				if (labelByte === undefined) break;

				if (sourceByte === 32 && !isAsciiLetter(labelByte)) {
					do {
						offset++;
					} while (
						start + offset < bytes.length &&
						!isAsciiLetter(bytes[start + offset])
					);
					sourceIndex++;
					continue;
				}

				if (labelByte !== sourceByte) break;
				offset++;
				sourceIndex++;
			}

			if (sourceIndex !== source.length) continue;

			const paddedReplacement = replacement.slice();
			while (paddedReplacement.length < offset) paddedReplacement.push(0);

			for (let index = 0; index < offset; index++) {
				bytes[start + index] = paddedReplacement[index] ?? 0;
			}
			start += offset - 1;
		}
	};

	// Google Maps also stores labels in binary buffers. Patch known processing
	// functions defensively, but never block the page if internals change.
	try {
		if (typeof globalThis._ === "object" && globalThis._) {
			const findFunction = (source) => Object.keys(globalThis._).find((key) => {
				const fn = globalThis._[key];
				return typeof fn === "function" && fn.toString() === source;
			});

			const processorName = findFunction(
				"(a,b)=>{if(a.length!==0)return b(a[0])}"
			);

			if (processorName) {
				const originalProcessor = globalThis._[processorName];
				globalThis._[processorName] = (functions, callback) => {
					const hookedFunction = function (...args) {
						if (!functions || functions.length === 0) return;
						const data = functions[0](...args);
						if (data && typeof data === "object") {
							for (const value of Object.values(data)) {
								if (value instanceof Uint8Array) patchLabelBytes(value);
							}
						}
						return data;
					};
					return originalProcessor([hookedFunction], callback);
				};
			}
		}
	} catch (_) {}
})();
