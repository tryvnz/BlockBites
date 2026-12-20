
// Homepage navigation indicator

const homeLink = document.getElementById("home-link");
const portalsLink = document.getElementById("portals-link");
const portalsSection = document.getElementById("portals");
const navbar = document.querySelector(".navbar");

function updateActiveLink() {
    const portalTop = portalsSection.getBoundingClientRect().top;

    if (portalTop <= navbar.offsetHeight + 40) {
        homeLink.classList.remove("active");
        portalsLink.classList.add("active");
    } else {
        portalsLink.classList.remove("active");
        homeLink.classList.add("active");
    }
}

if (homeLink && portalsLink && portalsSection && navbar) {
    window.addEventListener("scroll", updateActiveLink);
    updateActiveLink();
}


// Temporary form handling before Web3 integration

const forms = document.querySelectorAll("form");

forms.forEach(function (form) {
    form.addEventListener("submit", function (event) {
        event.preventDefault();
    });
});
