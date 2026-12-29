import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
    title: 'Ad Spy Q&A: ask questions about real Facebook ads',
    description: "Browse 300 real ads found by searching 'skincare' in the Meta Ad Library, with AI labels, and ask questions answered from the ads themselves.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en">
            <body>
                <header className="site-header">
                    <a href="/" className="logo">
                        Ad Spy <span>Q&amp;A</span>
                    </a>
                    <span className="tagline">300 real ads found by searching &lsquo;skincare&rsquo; in the Meta Ad Library, labeled by AI. Ask anything.</span>
                </header>
                <main>{children}</main>
                <footer className="site-footer">
                    Data: public Meta Ad Library, collected with{' '}
                    <a href="https://apify.com/mhassanazmat/meta-ads-spy" target="_blank" rel="noreferrer">
                        Meta Ads Spy
                    </a>
                    . AI labels can be wrong; check the ad itself.
                </footer>
            </body>
        </html>
    );
}
