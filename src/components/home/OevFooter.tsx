import { MapPin, Phone } from "lucide-react";
import { Link } from "react-router-dom";
import oevWordmark from "@/assets/oev-wordmark-dark.svg";
import { EVENT_PAGES } from "@/lib/eventPages";

const OevFooter = () => (
  <footer className="oev-footer">
    <div className="wrap">
      <div className="f-grid">
        <div>
          <img src={oevWordmark} alt="Orlando Event Venue" width={153} height={40} />
          <p>Modern venue for corporate events, celebrations, and presentations.</p>
        </div>
        <div>
          <h3>Location</h3>
          <p className="f-line">
            <MapPin size={16} aria-hidden />
            <span>
              3847 E Colonial Dr
              <br />
              Orlando, FL 32803
            </span>
          </p>
        </div>
        <div>
          <h3>Events</h3>
          {EVENT_PAGES.map((p) => (
            <p key={p.path}>
              {/* Full page load on purpose: each page has its own title and canonical in its HTML. */}
              <a className="f-event" href={p.path}>
                {p.label}
              </a>
            </p>
          ))}
        </div>
        <div>
          <h3>Contact</h3>
          <p className="f-line">
            <Phone size={16} aria-hidden />
            <span>407-974-5979</span>
          </p>
          <p className="f-note">
            <strong>Alcohol:</strong> bring your own, served by an OEV bartender ($99/hr, 2-hr min).
          </p>
        </div>
      </div>
      <div className="f-legal">
        <p>
          <Link to="/privacy-policy">Privacy Policy</Link>
          <span> | </span>
          <Link to="/terms-of-use">Terms of Use</Link>
        </p>
        <p>Copyright © 2026 Orlando Event Venue. All rights reserved.</p>
      </div>
    </div>
  </footer>
);

export default OevFooter;
