import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const content = "content/";
const pattern = ["**/*.md", "**/*.mdx"];

const theme = z.enum([
	"gray",
	"red",
	"pink",
	"purple",
	"blue",
	"green",
	"yellow",
	"orange",
	"yin",
]);

const baseSchema = z.object({
	title: z.string().optional(),
	desc: z.string().optional(),
	icon: z.string().optional(),
	tags: z.array(z.string()).default([]),
	related: z.array(z.string()).default([]),
});

const blogSchema = baseSchema.extend({
	title: z.string(),
	date: z.coerce.date(),
	publish: z.boolean().default(false),
	icon: z.string().default("fa-solid fa-signature"),
	cw: z.string().optional(),
});

const pageSchema = baseSchema.extend({
	date: z.coerce.date().optional(),
	icon: z.string().default("fa-solid fa-star"),
	collection: z.boolean().default(false),
	theme: theme.optional(),
	// shorter header band, for short index-style pages
	compact: z.boolean().default(false),
	// header band drawn once, never animated
	still: z.boolean().default(false),
});

const nowSchema = z.object({
	date: z.coerce.date(),
	// author: z.string(),
});

const blog = defineCollection({
	loader: glob({
		pattern: ["*.md", "*.mdx"],
		base: content + "blog",
	}),
	schema: blogSchema,
});

const pages = defineCollection({
	loader: glob({
		pattern,
		base: content + "pages",
	}),
	schema: pageSchema,
});

const now = defineCollection({
	loader: glob({
		pattern: ["*.md", "*.mdx"],
		base: content + "now",
	}),
	schema: nowSchema,
});

export const collections = {
	blog,
	pages,
	now,
};
