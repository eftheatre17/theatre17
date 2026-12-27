module.exports = {
  eleventyComputed: {
    title: (data) => data.drive?.accueil?.title,
    description: (data) => data.drive?.accueil?.description,
    ogTitle: (data) => data.drive?.accueil?.ogTitle,
    ogDescription: (data) => data.drive?.accueil?.ogDescription,
    jsonLd: (data) => data.drive?.accueil?.jsonLd,
  },
};
