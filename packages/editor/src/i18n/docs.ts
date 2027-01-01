import {getLocale} from './core';

/** Only localize the built-in guide. Extensions also supply links to other sites. */
export const docsLink = (url: string): string => {
    const base = 'https://gandi.kuke.ink/docs/';
    if (!url.startsWith(base)) return url;
    const page = url.slice(base.length).replace(/\.html(?=$|[?#])/, '');
    if (page.startsWith('en/')) return url;
    return base + (/^zh(?:-|$)/i.test(getLocale()) ? '' : 'en/') + page;
};
