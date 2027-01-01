// This nested Next app must not inherit Cloud's Payload/DB startup hook.
export function register() { /* Admin talks to Cloud only through the management gateway. */ }
