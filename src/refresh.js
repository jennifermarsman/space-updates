const { refreshUpdates } = require("./updateService");

refreshUpdates()
  .then((data) => {
    console.log(`Saved ${data.items.length} Artemis II updates and ${data.gallery.length} pictures.`);
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
