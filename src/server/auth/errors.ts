export class AuthError extends Error {
	constructor(
		message: string,
		readonly status: number,
		readonly code: string,
		readonly title: string
	) {
		super(message);
		this.name = new.target.name;
	}
}

export class InvalidCredentialsError extends AuthError {
	constructor() {
		super('The supplied login token is invalid.', 401, 'invalid_credentials', 'Unauthorized');
	}
}

export class DisplayNameRequiredError extends AuthError {
	constructor() {
		super('A display name is required for this login.', 422, 'display_name_required', 'Display Name Required');
	}
}

export class UnauthorizedError extends AuthError {
	constructor() {
		super('Authentication is required.', 401, 'authentication_required', 'Unauthorized');
	}
}

export class ForbiddenError extends AuthError {
	constructor(message = 'The current identity does not have permission for this operation.') {
		super(message, 403, 'forbidden', 'Forbidden');
	}
}

export class CsrfError extends AuthError {
	constructor() {
		super('The request origin is not allowed.', 403, 'invalid_origin', 'Forbidden');
	}
}

export class RateLimitError extends AuthError {
	constructor() {
		super('Too many login attempts. Try again later.', 429, 'rate_limited', 'Too Many Requests');
	}
}

export class AssistantRateLimitError extends AuthError {
	constructor() {
		super(
			'Too many assistant requests. Try again in a minute.',
			429,
			'assistant_rate_limited',
			'Too Many Requests'
		);
	}
}

export class ValidationError extends AuthError {
	constructor(message = 'The request body is invalid.') {
		super(message, 400, 'invalid_request', 'Bad Request');
	}
}

export class UnsupportedMediaTypeError extends AuthError {
	constructor(message = 'Requests with a body must use application/json.') {
		super(
			message,
			415,
			'unsupported_media_type',
			'Unsupported Media Type'
		);
	}
}

export class NotFoundError extends AuthError {
	constructor(message = 'The requested resource was not found.') {
		super(message, 404, 'not_found', 'Not Found');
	}
}

export class ConflictError extends AuthError {
	constructor(message: string) {
		super(message, 409, 'conflict', 'Conflict');
	}
}

export class ConfigurationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ConfigurationError';
	}
}
