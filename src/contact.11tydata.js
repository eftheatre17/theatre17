module.exports = {
  eleventyComputed: {
    title: (data) => data.drive?.contact?.title,
    description: (data) => data.drive?.contact?.description,
    ogTitle: (data) => data.drive?.contact?.ogTitle,
    ogDescription: (data) => data.drive?.contact?.ogDescription,
    jsonLd: (data) => data.drive?.contact?.jsonLd,
  },
};
