export const REPOSITORY_URL = "https://github.com/romilp619/exhume";

export function Footer() {
  return (
    <footer className="mt-16 border-t border-night-raised px-4 py-8 text-center text-sm text-mist-muted">
      <p>
        <a
          href={REPOSITORY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-mist underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember"
        >
          GitHub repository
        </a>
        <span aria-hidden="true"> &middot; </span>
        MIT License
        <span aria-hidden="true"> &middot; </span>
        Built with Kiro
      </p>
    </footer>
  );
}
