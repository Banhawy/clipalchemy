// Platform detection lives in the shared contract so web (dispatch) and the
// worker (pipeline) use one implementation.
export { detectPlatform, type Platform } from "@clipalchemy/contract";
