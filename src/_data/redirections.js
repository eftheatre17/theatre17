/**
 * Anciennes adresses du site (redirections statiques), chargées depuis Google Drive.
 */
const { loadDriveData } = require("../../scripts/lib/load-drive-data");

module.exports = () => loadDriveData().redirections;
