/** Historical records and external providers may contain a placeholder rather than a product name. */
export function getIdentifiedProductName(name: string | null | undefined, barcode: string): string | undefined {
    const trimmedName = typeof name === 'string' ? name.trim() : undefined;
    if (!trimmedName) return undefined;

    const normalized = trimmedName.toLowerCase();
    if (normalized === 'produto desconhecido' ||
        normalized === 'unknown product' ||
        trimmedName === barcode.trim()) {
        return undefined;
    }

    return trimmedName;
}
