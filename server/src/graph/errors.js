import { EXIT_INVALID } from "./constants.js";
import { publicError } from "./redact.js";

export class GraphInputError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GraphInputError";
    this.code = code;
    this.exitCode = EXIT_INVALID;
  }

  toPublic() {
    return publicError(this.code, this.message);
  }
}
