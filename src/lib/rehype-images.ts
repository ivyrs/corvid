interface HastNode {
	type: string;
	tagName?: string;
	properties?: Record<string, unknown>;
	children?: HastNode[];
	value?: string;
}

function isElement(node: HastNode, tagName: string): boolean {
	return node.type === "element" && node.tagName === tagName;
}

function addClass(node: HastNode, className: string) {
	node.properties ??= {};
	const current = node.properties.className;
	const classes = Array.isArray(current)
		? current
		: typeof current === "string"
			? current.split(/\s+/)
			: [];

	if (!classes.includes(className)) classes.push(className);
	node.properties.className = classes;
}

function imageFromMedia(node: HastNode): HastNode | undefined {
	if (isElement(node, "img")) return node;
	if (isElement(node, "a") && node.children?.length === 1) {
		const image = node.children[0];
		if (isElement(image, "img")) return image;
	}
}

function createFigure(media: HastNode): HastNode {
	const image = imageFromMedia(media);
	if (!image) return media;

	image.properties ??= {};
	if (!("alt" in image.properties)) {
		throw new Error("Markdown images require alt text.");
	}

	addClass(image, "corvid-image__media");
	const title = image.properties.title;
	delete image.properties.title;

	const children = [media];
	if (typeof title === "string" && title.length > 0) {
		children.push({
			type: "element",
			tagName: "figcaption",
			properties: { className: ["corvid-image__caption"] },
			children: [{ type: "text", value: title }],
		});
	}

	return {
		type: "element",
		tagName: "figure",
		properties: {
			className: ["corvid-image", "corvid-image--natural"],
		},
		children,
	};
}

function transformChildren(parent: HastNode) {
	if (!parent.children) return;

	parent.children = parent.children.map((child) => {
		if (
			isElement(child, "p") &&
			child.children?.length === 1 &&
			imageFromMedia(child.children[0])
		) {
			return createFigure(child.children[0]);
		}

		if (isElement(child, "img")) return createFigure(child);

		transformChildren(child);
		return child;
	});
}

export function rehypeCorvidImages() {
	return (tree: HastNode) => transformChildren(tree);
}
