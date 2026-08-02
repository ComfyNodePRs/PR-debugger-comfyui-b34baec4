import js from "@eslint/js";
import globals from "globals";

export default [
  js.configs.recommended,
	{
		files: ["**/*.js", "**/*.cjs", "**/*.mjs"],
		rules: {
		},
    languageOptions: {
      globals: {
        ...globals.browser, // Enables window, document, fetch, etc.
      },
    },
	},
];
