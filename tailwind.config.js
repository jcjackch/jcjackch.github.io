// Tailwind CSS v3 config for assets/site.css (see the build command at the top of assets/site.src.css).
// Colours come from CSS variables in site.src.css, so light and dark mode share every class.
const rgb = name => `rgb(var(--c-${name}) / <alpha-value>)`;

module.exports = {
    content: ['./index.html', './assets/**/*.js', '!./assets/travel/vendor/**'],
    darkMode: 'media',
    theme: {
        extend: {
            fontFamily: {
                serif: ['Newsreader', 'Georgia', '"Times New Roman"', 'serif'],
                ui: ['ui-sans-serif', '-apple-system', 'BlinkMacSystemFont', '"Segoe UI"', 'Helvetica', 'Arial', 'sans-serif'],
            },
            colors: {
                ink: { DEFAULT: rgb('ink'), soft: rgb('ink-soft'), faint: rgb('ink-faint') },
                rule: rgb('rule'),
                paper: rgb('paper'),
                surface: rgb('surface'),
                well: rgb('well'),
                dot: rgb('dot'),
                selection: rgb('selection'),
                trail: { DEFAULT: rgb('trail'), bright: rgb('trail-bright') },
                slopes: { DEFAULT: rgb('slopes'), bright: rgb('slopes-bright') },
            },
        },
    },
};
