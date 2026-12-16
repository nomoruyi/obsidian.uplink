export interface HttpRequest {
	url: string;
	method: "GET" | "POST";
	headers: Record<string, string>;
	body?: string;
}

export interface HttpResponse {
	status: number;
	/** undefined when the body is not JSON. */
	json: unknown;
}

/** Rejects only when the service cannot be reached; every answer resolves. */
export type Http = (req: HttpRequest) => Promise<HttpResponse>;

/** auth: token rejected. network: service unreachable or failing. config: settings wrong or incomplete. */
export type SyncErrorKind = "auth" | "network" | "config";

export class SyncError extends Error {
	constructor(
		readonly kind: SyncErrorKind,
		message: string,
	) {
		super(message);
	}
}
