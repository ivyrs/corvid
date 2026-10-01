import type { ShikiTransformer, ThemeRegistration } from "shiki";

export const codeBlockUi: ShikiTransformer = {
	name: "corvid:code-block-ui",

	pre(node) {
		const lang = this.options.lang || "text";

		node.properties["data-language"] = lang;
		node.properties.class = [
			...(Array.isArray(node.properties.class)
				? node.properties.class
				: []),
			"code-block",
		];
	},
};

export const uchuDark: ThemeRegistration = {
	name: "uchu-dark",
	type: "dark",

	colors: {
		"editor.background": "oklch(14.38% 0.007 256.88)",
		"editor.foreground": "oklch(91.87% 0.003 264.54)",
	},

	tokenColors: [
		// comments — Catppuccin Overlay 2
		{
			scope: [
				"comment",
				"punctuation.definition.comment",
			],
			settings: {
				foreground: "oklch(61.01% 0.005 271.34)", // yin-5
				fontStyle: "italic",
			},
		},

		// keywords — Catppuccin Mauve
		{
			scope: [
				"keyword",
				"keyword.control",
				"keyword.operator.new",
				"storage",
				"storage.type",
				"storage.modifier",
			],
			settings: {
				foreground: "oklch(78.68% 0.091 305)", // purple-2
			},
		},

		// strings — Catppuccin Green
		{
			scope: [
				"string",
				"string.quoted",
				"string.template",
			],
			settings: {
				foreground: "oklch(83.74% 0.139 146.57)", // green-3
			},
		},

		// regex / escape sequences — Catppuccin Pink
		{
			scope: [
				"string.regexp",
				"constant.character.escape",
				"constant.other.character-class",
			],
			settings: {
				foreground: "oklch(88.9% 0.066 354.39)", // pink-3
			},
		},

		// numbers + constants — Catppuccin Peach
		{
			scope: [
				"constant.numeric",
				"constant.language",
				"constant.other",
			],
			settings: {
				foreground: "oklch(83.56% 0.108 56.49)", // orange-3
			},
		},

		// symbols / atoms / builtins — Catppuccin Red
		{
			scope: [
				"constant.language.symbol",
				"support.function",
				"support.constant",
				"variable.language",
			],
			settings: {
				foreground: "oklch(78.78% 0.109 4.54)", // red-2
			},
		},

		// functions / methods — Catppuccin Blue
		{
			scope: [
				"entity.name.function",
				"meta.function-call",
				"support.function",
			],
			settings: {
				foreground: "oklch(80.17% 0.091 258.88)", // blue-2
			},
		},

		// properties — also Catppuccin Blue
		{
			scope: [
				"variable.other.property",
				"support.type.property-name",
				"meta.object-literal.key",
			],
			settings: {
				foreground: "oklch(80.17% 0.091 258.88)", // blue-2
			},
		},

		// parameters — Catppuccin Maroon
		// uchū has no maroon, so use a softer red
		{
			scope: [
				"variable.parameter",
				"meta.function.parameters variable",
			],
			settings: {
				foreground: "oklch(88.98% 0.052 3.28)", // red-1
			},
		},

		// types / classes / interfaces / attributes — Catppuccin Yellow
		{
			scope: [
				"entity.name.type",
				"entity.name.class",
				"entity.name.interface",
				"entity.other.attribute-name",
				"support.type",
				"support.class",
				"storage.type.class",
			],
			settings: {
				foreground: "oklch(92.76% 0.098 92.58)", // yellow-3
			},
		},

		// enum variants — Catppuccin Teal
		// uchū has no teal, use a lighter green
		{
			scope: [
				"constant.other.enum",
				"variable.other.enummember",
			],
			settings: {
				foreground: "oklch(88.77% 0.096 147.71)", // green-2
			},
		},

		// macros — Catppuccin Rosewater
		// closest uchū analogue is pale pink
		{
			scope: [
				"entity.name.function.preprocessor",
				"meta.preprocessor",
			],
			settings: {
				foreground: "oklch(92.14% 0.046 352.31)", // pink-2
			},
		},

		// operators — Catppuccin Sky
		// use a lighter blue than functions
		{
			scope: [
				"keyword.operator",
				"keyword.operator.assignment",
				"keyword.operator.arithmetic",
				"keyword.operator.logical",
				"keyword.operator.comparison",
			],
			settings: {
				foreground: "oklch(89.66% 0.046 260.67)", // blue-1
			},
		},

		// braces / delimiters — Catppuccin Overlay 2
		{
			scope: [
				"punctuation",
				"punctuation.definition",
				"punctuation.separator",
				"punctuation.terminator",
			],
			settings: {
				foreground: "oklch(69.17% 0.004 247.88)", // yin-4
			},
		},

		// default variables / identifiers
		{
			scope: [
				"variable",
				"identifier",
			],
			settings: {
				foreground: "oklch(91.87% 0.003 264.54)", // yin-1
			},
		},
	],
};
