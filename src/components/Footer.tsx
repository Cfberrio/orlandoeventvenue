import { MapPin, Phone } from "lucide-react";
import { Link } from "react-router-dom";
import oevWordmark from "@/assets/oev-wordmark-dark.svg";
import { openConsentManager } from "@/lib/tracking/consent";
const Footer = () => {
  return <footer className="bg-black text-white py-12">
      <div className="container mx-auto px-4">
        <div className="max-w-6xl mx-auto">
          <div className="grid md:grid-cols-3 gap-8 mb-8">
            <div>
              <img src={oevWordmark} alt="Orlando Event Venue" width={153} height={40} className="h-10 w-auto mb-4" />
              <p className="text-sm opacity-90">
                Modern venue for corporate events, celebrations, and presentations.
              </p>
            </div>

            <div>
              <h3 className="font-bold mb-4">Location</h3>
              <div className="flex items-start gap-2 text-sm opacity-90">
                <MapPin className="w-4 h-4 mt-1 flex-shrink-0" />
                <span>3847 E Colonial Dr<br />Orlando, FL 32803</span>
              </div>
            </div>

            <div>
              <h3 className="font-bold mb-4">Contact</h3>
              <div className="flex items-center gap-2 text-sm opacity-90 mb-4">
                <Phone className="w-4 h-4 flex-shrink-0" />
                <span>407-974-5979
              </span>
              </div>
              <div className="text-sm opacity-90">
                <p>
                  <span className="font-semibold">Alcohol:</span> bring your own, served by an OEV bartender ($99/hr, 2-hr min).
                </p>
              </div>
            </div>
          </div>

          <div className="border-t border-white/20 pt-8 text-center text-sm opacity-75 space-y-2">
            <div className="flex items-center justify-center gap-4">
              <Link to="/privacy-policy" className="hover:underline hover:opacity-100 transition-opacity">
                Privacy Policy
              </Link>
              <span>|</span>
              <Link to="/terms-of-use" className="hover:underline hover:opacity-100 transition-opacity">
                Terms of Use
              </Link>
              <span>|</span>
              {/* Re-opens the cookie banner in "manage" mode. Required for any
                  banner to be revisitable after the first dismissal. */}
              <button
                type="button"
                onClick={() => openConsentManager()}
                className="hover:underline hover:opacity-100 transition-opacity"
              >
                Cookie Settings
              </button>
            </div>
            <p>Copyright © 2026 Orlando Event Venue. All rights reserved.</p>
          </div>
        </div>
      </div>
    </footer>;
};
export default Footer;