import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { glob } from "astro/loaders";

const pattern = ["*.md", "*.mdx"];
const p = "content/";

const blog = defineCollection({
	loader: glob({ pattern: pattern, base: p + "blog" }),
	schema: z.object({
		date: z.coerce.date(),
		title: z.string(),
		tags: z.array(z.string()).optional(),
		desc: z.string().optional(),
		publish: z.boolean().default(false),
		icon: z.string().default("fa-solid fa-signature"),
		cw: z.string().optional(),
	}),
});

const pages = defineCollection({
	loader: glob({ pattern: ["**/*.md", "**/*.mdx"], base: p + "pages" }),
	schema: z.object({
		title: z.string().optional(), // should be auto generated from file name
		desc: z.string().optional(),
		date: z.date().optional(),
		icon: z.string().default("fa-solid fa-star"),
		related: z.array(z.string()).optional(),
		collection: z.boolean().default(false),
		theme: z
			.enum([
				"gray",
				"red",
				"pink",
				"purple",
				"blue",
				"green",
				"yellow",
				"orange",
				"yin",
			])
			.optional(),
	}),
});

const now = defineCollection({
	loader: glob({ pattern: pattern, base: p + "now" }),
	schema: z.object({
		date: z.coerce.date(),
		// author: z.string()
	}),
});

export const collections = { blog, pages, now };
