export interface TaxonomyOption {
	id: string;
	name: string;
	slug: string;
}

export interface ManagedTaxonomy extends TaxonomyOption {
	postCount: number;
}

export interface PublicTaxonomy {
	name: string;
	slug: string;
	postCount: number;
}

export interface TaxonomyLists {
	categories: ManagedTaxonomy[];
	tags: ManagedTaxonomy[];
}

export interface TaxonomyOptions {
	categories: TaxonomyOption[];
	tags: TaxonomyOption[];
}
