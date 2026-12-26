import { MongoBinary } from "mongodb-memory-server";

/** Runs once, before the network is closed for the tests: a new computer downloads the MongoDB program here. */
export default async function setup() {
  await MongoBinary.getPath();
}
