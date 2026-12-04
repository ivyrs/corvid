/** @type {import("prettier").Config} */
export default {
	useTabs: true,
	// existing code wraps as if a tab were 4 columns wide
	tabWidth: 4,
	plugins: ["prettier-plugin-astro", "prettier-plugin-tailwindcss"],
	overrides: [
		{
			// pnpm writes package.json with two-space indentation
			files: "package.json",
			options: { useTabs: false, tabWidth: 2 },
		},
		{
			files: "*.jsonc",
			options: { trailingComma: "none" },
		},
	],
};
