/** Automatic refresh of one note at most this often. */
export const AUTO_INTERVAL = 30 * 60 * 1000;

/**
 * The note before `current`: the name with the latest parsed time that is
 * still earlier. null when `current` does not parse or nothing is earlier.
 */
export function previousName(
	names: string[],
	current: string,
	parse: (name: string) => number | null,
): string | null {
	const now = parse(current);
	if (now === null) return null;
	let best: string | null = null;
	let bestTime = -Infinity;
	for (const name of names) {
		const time = parse(name);
		if (time !== null && time < now && time > bestTime) {
			best = name;
			bestTime = time;
		}
	}
	return best;
}

/** "a, b\nc" -> ["a", "b", "c"] */
export function splitList(value: string): string[] {
	return value
		.split(/[,\n]/)
		.map((part) => part.trim())
		.filter((part) => part !== "");
}

export interface AutoCheck {
	enabled: boolean;
	/** Note name format; empty switches automatic refresh off. */
	format: string;
	noteName: string;
	/** Today's date in the note name format. */
	todayName: string;
	/** When this note was last refreshed automatically in this session. */
	last: number | undefined;
	now: number;
}

/** Only the current note refreshes on its own, and not more often than AUTO_INTERVAL. */
export function autoRefreshDue(c: AutoCheck): boolean {
	return (
		c.enabled &&
		c.format !== "" &&
		c.noteName === c.todayName &&
		(c.last === undefined || c.now - c.last >= AUTO_INTERVAL)
	);
}
