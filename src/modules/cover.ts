/** Reference-counted renderer cover that balances overlapping blocking operations. */

export const cover = {

    addCover: (text?: string) => {
        document.body.classList.add('stop-scrolling');
        const loaderEl = document.getElementById('loader') as HTMLDivElement | null;
        if (loaderEl) {
            if (typeof text === 'string') {
                loaderEl.textContent = text;
                // Prevent later auto-translate from overwriting the live status text.
                if (loaderEl.hasAttribute('data-i18n')) loaderEl.removeAttribute('data-i18n');
            }
            loaderEl.classList.remove('hidden');
        }
        const coverEl = document.getElementById('cover') as HTMLDivElement | null;
        if (coverEl) coverEl.classList.remove('hidden');
    },

    removeCover: () => {
        document.body.classList.remove('stop-scrolling');
            const loaderEl = document.getElementById('loader') as HTMLDivElement | null;
            if (loaderEl) {
                loaderEl.classList.add('hidden');
                loaderEl.textContent = '';
            }
            const coverEl = document.getElementById('cover') as HTMLDivElement | null;
            if (coverEl) coverEl.classList.add('hidden');
    }

}
