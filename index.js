require("dotenv").config();
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const { MongoClient, ServerApiVersion, ObjectId } = require("mongodb");
const jwt = require("jsonwebtoken");



const port = process.env.PORT || 3000;
const app = express();
// middleware
const corsOptions = {
  origin: ["http://localhost:5173" ],
  // origin: [ "https://tomorrow-130f9.web.app"],
  credentials: true,
  optionSuccessStatus: 200,
};

// Stripe
const stripe = require('stripe')(process.env.STRIPE_SK_KEY);

app.use(cors(corsOptions));

app.use(express.json());
app.use(cookieParser());

const verifyToken = async (req, res, next) => {
  const token = req.cookies?.token;

  if (!token) {
    return res.status(401).send({ message: "unauthorized access" });
  }
  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) {
      console.log(err);
      return res.status(401).send({ message: "unauthorized access" });
    }
    req.user = decoded;
    next();
  });
};

// Create a MongoClient with a MongoClientOptions object to set the Stable API version

const uri =`mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.0ksef.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});
async function run() {
  const db = client.db("Secure_Tomorrow");
  const usersCollection = db.collection("users");
  const policiesCollection = db.collection("policies");
  const quotesCollection = db.collection("quotes");
  const applicationsCollection = db.collection("applications");
  const blogsCollection = db.collection('blogs')
  const claimsCollection = db.collection("claims")
  const reviewsCollection = db.collection("reviews");

  try {
    const verifyAdmin = async (req, res, next) => {
      const email = req?.user?.email;
      const user = await usersCollection.findOne({
        email,
      });
      console.log(user?.role);
      if (!user || user?.role !== "admin")
        return res
          .status(403)
          .send({ message: "Admin only Actions!", role: user?.role });

      next();
    };

    const verifyAgent = async (req, res, next) => {
      const email = req?.user?.email;
      const user = await usersCollection.findOne({
        email,
      });
      console.log(user?.role);
      if (!user || user?.role !== "agent")
        return res
          .status(403)
          .send({ message: "Agent only Actions!", role: user?.role });

      next();
    };

    // Generate jwt token
    app.post("/jwt", async (req, res) => {
      const email = req.body;
      const token = jwt.sign(email, process.env.ACCESS_TOKEN_SECRET, {
        expiresIn: "365d",
      });
      res
        .cookie("token", token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
        })
        .send({ success: true });
    });
    // Logout
    app.get("/logout", async (req, res) => {
      try {
        res
          .clearCookie("token", {
            maxAge: 0,
            secure: process.env.NODE_ENV === "production",
            sameSite: process.env.NODE_ENV === "production" ? "none" : "strict",
          })
          .send({ success: true });
      } catch (err) {
        res.status(500).send(err);
      }
    });

    // save or update a users info in db
    app.post("/user", async (req, res) => {
      const userData = req.body;
      userData.role = "customer";
      userData.created_at = new Date().toISOString();
      userData.last_loggedIn = new Date().toISOString();
      const query = {
        email: userData?.email,
      };
      const alreadyExists = await usersCollection.findOne(query);
      console.log("User already exists: ", !!alreadyExists);
      if (!!alreadyExists) {
        console.log("Updating user data......");
        const result = await usersCollection.updateOne(query, {
          $set: { last_loggedIn: new Date().toISOString() },
        });
        return res.send(result);
      }

      console.log("Creating user data......");
      // return console.log(userData)
      const result = await usersCollection.insertOne(userData);
      res.send(result);
    });

    // get all users for admin
    app.get("/all-users", verifyToken, verifyAdmin, async (req, res) => {
      console.log(req.user);
      const filter = {
        email: {
          $ne: req?.user?.email,
        },
      };
      const result = await usersCollection.find(filter).toArray();
      res.send(result);
    });

    // get a user's role
    app.get("/user/role/:email", async (req, res) => {
      const email = req.params.email;
      const result = await usersCollection.findOne({ email });
      if (!result) return res.status(404).send({ message: "User Not Found." });
      res.send({ role: result?.role });
    });

    // update a user's role
    app.patch(
      "/user/role/update/:email",
      verifyToken,
      verifyAdmin,
      async (req, res) => {
        const email = req.params.email;

        // check if target user is admin
        const targetUser = await usersCollection.findOne({ email });
        if (targetUser?.role === "admin") {
          return res.status(403).send({ message: "Cannot modify admin role." });
        }

        const { role } = req.body;
        console.log(role);

        const filter = { email: email };
        const updateDoc = {
          $set: {
            role,
            status: "verified",
          },
        };
        const result = await usersCollection.updateOne(filter, updateDoc);
        console.log(result);
        res.send(result);
      }
    );

    // Featured Agents API
app.get("/featured-agents", async (req, res) => {
  try {
    const agents = await usersCollection
      .find({ role: "agent" })
      .project({ name: 1, photoURL: 1, experience: 1, specialties: 1 })
      .limit(3)
      .toArray();

    res.send(agents);
  } catch (error) {
    console.error("Error fetching agents:", error);
    res.status(500).send({ message: "Failed to load agents" });
  }
});


    // get all policies
    // app.get("/policies", async (req, res) => {
    //   try {
    //     const result = await policiesCollection.find().toArray();
    //     res.send(result);
    //   } catch (error) {
    //     console.error("Error fetching policies:", error);
    //     res.status(500).send({ message: "Internal Server Error" });
    //   }
    // });

    // Backend: Get filtered + paginated policies
 app.get('/policies', async (req, res) => {
  const { category, keyword = '', page = 1, limit = 9 } = req.query;
  
  // Query তৈরির সময় keyword দিয়ে title বা category খুঁজবে
  const query = {
    $or: [
      { title: { $regex: keyword, $options: 'i' } },
      { category: { $regex: keyword, $options: 'i' } },
    ],
  };

  // যদি category দেওয়া থাকে, তাহলে category অনুসারে ফিল্টার হবে
  if (category) {
    query.category = category;
  }

  const skip = (page - 1) * limit;
  
  // এখানে সঠিক collection এর নাম ব্যবহার করতে হবে
  const total = await policiesCollection.countDocuments(query);
  const policies = await policiesCollection
    .find(query)
    .skip(skip)
    .limit(parseInt(limit))
    .toArray();

  const totalPages = Math.ceil(total / limit);

  res.send({ policies, totalPages });
});




app.get("/policies/:id", async (req, res) => {
  const id = req.params.id;

  // ID ভ্যালিডেশন
  if (!ObjectId.isValid(id)) {
    return res.status(400).send({ message: "Invalid ID format" });
  }

  try {
    const policy = await policiesCollection.findOne({
      _id: new ObjectId(id),
    });

    if (!policy) {
      return res.status(404).send({ message: "Policy not found" });
    }

    res.send(policy);
  } catch (error) {
    console.error("Error fetching policy:", error);
    res.status(500).send({ message: "Server error" });
  }
});


    // add a plant in db
    app.post("/add-policies", verifyToken, async (req, res) => {
      const plant = req.body;
      const result = await policiesCollection.insertOne(plant);
      res.send(result);
    });

    // পলিসি আপডেট করার রাউট
    app.patch("/policies/:id", verifyToken, verifyAdmin, async (req, res) => {
      try {
        const id = req.params.id;
        const updatedData = req.body; // frontend থেকে যেই নতুন ডাটা আসবে

        const filter = { _id: new ObjectId(id) };
        const updateDoc = { $set: updatedData };

        const result = await policiesCollection.updateOne(filter, updateDoc);

        if (result.matchedCount === 0) {
          return res.status(404).send({ message: "পলিসি পাওয়া যায়নি" });
        }

        res.send({ success: true, message: "পলিসি সফলভাবে আপডেট হয়েছে" });
      } catch (error) {
        console.error("পলিসি আপডেট করতে সমস্যা:", error);
        res.status(500).send({ success: false, message: "সার্ভার এরর" });
      }
    });

    // ✅ DELETE a policy by ID
    app.delete("/policies/:id", verifyToken, verifyAdmin, async (req, res) => {
      try {
        const id = req.params.id;
        const result = await policiesCollection.deleteOne({
          _id: new ObjectId(id),
        });

        if (result.deletedCount === 0) {
          return res
            .status(404)
            .send({ message: "Policy not found or already deleted." });
        }

        res.send({ success: true, message: "Policy deleted successfully." });
      } catch (error) {
        console.error("Error deleting policy:", error);
        res
          .status(500)
          .send({ success: false, message: "Internal Server Error" });
      }
    });

    // POST: Calculate premium estimate
app.post("/get-quote", verifyToken, async (req, res) => {
  try {
    const { age, gender, coverage, duration, smoker } = req.body;

    // Premium calculation logic (example only)
    const baseRate = 323; // per 10,000 coverage
    let multiplier = 1;
    if (age > 30) multiplier += 0.2;
    if (smoker === "yes") multiplier += 0.5;
    if (gender === "female") multiplier -= 0.1;

    const monthly = ((coverage / 10000) * baseRate * multiplier) / 12;
    const annual = monthly * 12;

    res.send({ monthly: monthly.toFixed(2), annual: annual.toFixed(2) });
  } catch (err) {
    res.status(500).send({ message: "Failed to calculate quote." });
  }
});

// POST: Submit application form
app.post("/submit-application", verifyToken, async (req, res) => {
  try {
    const formData = req.body;
    formData.email = req.user.email;
    formData.status = "Pending";
    formData.submittedAt = new Date();
    const result = await applicationsCollection.insertOne(formData);
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to submit application." });
  }
});


// --------- Manage application -------------
app.get("/applications", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const result = await applicationsCollection.find().toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to fetch applications" });
  }
});


app.patch("/applications/:id/status", verifyToken, verifyAdmin, async (req, res) => {
  const id = req.params.id;
  const { status, agentEmail } = req.body;

  const updateDoc = {
    $set: {
      status,
      ...(agentEmail && { assignedAgent: agentEmail }),
    },
  };

  const result = await applicationsCollection.updateOne(
    { _id: new ObjectId(id) },
    updateDoc
  );

  res.send(result);
});


app.get("/agents", verifyToken, verifyAdmin, async (req, res) => {
  try {
    const result = await usersCollection.find({ role: "agent" }).toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ message: "Failed to load agents" });
  }
});


// --------- Application --------
// ✅ এই রাউটে এজেন্ট নিজের কাছে অ্যাসাইন হওয়া সব অ্যাপ্লিকেশন দেখতে পারবে
app.get("/applications/agent", verifyToken, verifyAgent, async (req, res) => {
  try {
    const email = req.user.email;
    const result = await applicationsCollection
      .find({ assignedAgent: email })
      .toArray();
    res.send(result);
  } catch (error) {
    res.status(500).send({ error: "Failed to fetch assigned applications" });
  }
});

app.patch("/application-status/:id", verifyToken, verifyAgent, async (req, res) => {
  const id = req.params.id;
  const { status, policyId } = req.body;

  try {
    // স্ট্যাটাস আপডেট
    const updateRes = await applicationsCollection.updateOne(
      { _id: new ObjectId(id) },
      { $set: { status: status } }
    );

    // যদি Approved হয়, তাহলে ঐ policy এর purchaseCount বাড়াতে হবে
    if (status === "Approved" && policyId) {
      await policiesCollection.updateOne(
        { _id: new ObjectId(policyId) },
        { $inc: { purchaseCount: 1 } }
      );
    }

    res.send(updateRes);
  } catch (err) {
    res.status(500).send({ error: "Failed to update status" });
  }
});


// ----- api claims ----

// Get all pending claims
app.get('/claims',verifyToken, async (req, res) => {
  const status = req.query.status;
  const query = status ? { status } : {};
  const result = await claimsCollection.find(query).toArray();
  res.send(result);
});

// Approve a claim
app.patch('/claims/:id',verifyToken, async (req, res) => {
  const id = req.params.id;
  const updateDoc = {
    $set: {
      status: "approved"
    }
  };
  const result = await claimsCollection.updateOne({ _id: new ObjectId(id) }, updateDoc);
  res.send(result);
});




// ------- NEWS Letter subscription --------

app.post('/newsletter', async (req, res) => {
  try {
    const data = req.body; // { name, email }
    const result = await db.collection('newsletter').insertOne(data);
    res.send(result);
  } catch (err) {
    res.status(500).send({ error: 'Failed to save subscription' });
  }
});


// customer ----------
// ইউজারের পলিসি গুলো নিয়ে আসা (user email দিয়ে filter)
app.get('/my-policies', verifyToken, async (req, res) => {
  const email = req.user.email;
  const policies = await applicationsCollection.find({ email }).toArray();
  res.send(policies);
});

// রিভিউ সাবমিট করার API (নাম ও ছবি সহ)
// app.post('/reviews',  async (req, res) => {
//   const { policyId, rating, feedback } = req.body;

//   // ইউজারের তথ্য (নাম ও ছবি) বের করা
//   const user = await usersCollection.findOne({ email: req.user.email });
//   const review = {
//     policyId,
//     rating,
//     feedback,
//     userEmail: req.user.email,
//     userName: user?.name || "Anonymous",
//     userImage: user?.photoURL || "https://i.ibb.co/2kR1Bcg/default-user.png",
//     createdAt: new Date(),
//   };

//   const result = await reviewsCollection.insertOne(review);
//   res.send(result);
// });

app.post('/reviews', async (req, res) => {
  try {
    const { policyId, rating, feedback, userEmail } = req.body;

    // ইউজারের তথ্য বের করা (ইমেইল থেকে)
    const user = await usersCollection.findOne({ email: userEmail });

    const review = {
      policyId,
      rating,
      feedback,
      userEmail,
      userName: user?.name || "Anonymous",
      userImage: user?.photoURL || "https://i.ibb.co/2kR1Bcg/default-user.png",
      createdAt: new Date(),
    };

    const result = await reviewsCollection.insertOne(review);
    res.send(result);
  } catch (error) {
    console.error("Review submission error:", error.message);
    res.status(500).send({ message: "Internal server error" });
  }
});


// হোমপেজে সর্বশেষ ৫ রিভিউ
app.get('/reviews', async (req, res) => {
  const reviews = await reviewsCollection.find().sort({ createdAt: -1 }).limit(5).toArray();
  res.send(reviews);
});



//---------- Approved policies -----------
app.get('/approved-policies', verifyToken, async (req, res) => {
  const email = req.user.email;
  const policies = await applicationsCollection.find({ email, status: "Approved" }).toArray();
  res.send(policies);
});


// ======================
// Stripe Payment Routes
// ======================

// 1) Create Payment Intent
app.post("/create-payment-intent", async (req, res) => {
  const { amount } = req.body;

  if (!amount) {
    return res.status(400).json({ error: "Amount is required" });
  }

  try {
    const paymentIntent = await stripe.paymentIntents.create({
      amount: parseInt(amount),
      currency: "usd",
      payment_method_types: ["card"],
    });

    res.send({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (err) {
    console.error("Stripe error:", err);
    res.status(500).send({ error: "Payment Intent creation failed" });
  }
});


// server-side route
app.patch("/applications/payment/:id", async (req, res) => {
  const id = req.params.id;
  const updateInfo = req.body;

  const result = await applicationsCollection.updateOne(
    { _id: new ObjectId(id) },
    { $set: updateInfo }
  );

  res.send(result);
});



// ------------
// GET /policies/popular
app.get("/policies/popular", async (req, res) => {
  const result = await policiesCollection.find()
    .sort({ popularity: -1 })
    .limit(6)
    .toArray();
  res.send(result);
});



// ----- BLOG API start ------------
app.post("/blogs", async (req, res) => {
  const blog = req.body;
  const result = await blogsCollection.insertOne(blog);
  res.send(result);
});

// সব blog পাবলিকলি দেখানোর জন্য — All Blogs Page এর জন্য
app.get('/blogs-public', async (req, res) => {
  try {
    const blogs = await blogsCollection.find().toArray();
    res.send(blogs);
  } catch (error) {
    res.status(500).send({ message: 'Failed to fetch blogs' });
  }
});


app.get('/blogs', verifyToken, async (req, res) => {
  const email = req.query.email;
  const user = await usersCollection.findOne({ email });
  let blogs;

  if (user?.role === 'admin') {
    blogs = await blogsCollection.find().toArray(); // সব ব্লগ
  } else {
    blogs = await blogsCollection.find({ authorEmail: email }).toArray(); // seller-specific
  }

  res.send(blogs);
});

// app.get("/blogs", async (req, res) => {
//   const result = await blogsCollection.find().toArray();
//   res.send(result);
// });

app.get('/blogs/:id', async (req, res) => {
  const id = req.params.id;
  try {
    const blog = await blogsCollection.findOne({ _id: new ObjectId(id) });
    res.send(blog);
  } catch (error) {
    res.status(500).send({ message: 'Failed to fetch blog' });
  }
});


app.patch("/blogs/:id", async (req, res) => {
  const id = req.params.id;
  const blog = await blogsCollection.findOne({ _id: new ObjectId(id) });

  if (!blog) return res.status(404).send({ error: "Blog not found" });

  const updated = await blogsCollection.findOneAndUpdate(
    { _id: new ObjectId(id) },
    { $inc: { visits: 1 } },
    { returnDocument: "after" }
  );

  res.send(updated.value);
});

// Express.js (server side)
// app.patch('/blogs/visit/:id', async (req, res) => {
//   const id = req.params.id;
//   try {
//     const result = await blogsCollection.updateOne(
//       { _id: new ObjectId(id) },
//       { $inc: { visitCount: 1 } }
//     );
//     res.send(result);
//   } catch (err) {
//     res.status(500).send({ message: 'Failed to update visit count' });
//   }
// });
app.patch('/blogs/:id/visit', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await blogsCollection.updateOne(
      { _id: new ObjectId(id) },
      { $inc: { visitCount: 1 } }
    );
    if (result.modifiedCount === 1) {
      res.send({ message: 'Visit count incremented' });
    } else {
      res.status(404).send({ message: 'Blog not found' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).send({ message: 'Failed to update visit count' });
  }
});




app.put("/blogs/:id", async (req, res) => {
  const id = req.params.id;
  const updatedBlog = req.body;

  if (!ObjectId.isValid(id)) {
    return res.status(400).send({ message: "Invalid blog ID" });
  }

  try {
    const result = await blogsCollection.updateOne(
      { _id: new ObjectId(id) },
      {
        $set: {
          title: updatedBlog.title,
          image: updatedBlog.image,
          details: updatedBlog.details,
        },
      }
    );

    if (result.modifiedCount > 0) {
      res.send({ success: true, message: "Blog updated successfully" });
    } else {
      res.status(404).send({ success: false, message: "Blog not found or no change" });
    }
  } catch (error) {
    console.error("Update Error:", error);
    res.status(500).send({ success: false, message: "Server error" });
  }
});



app.delete("/blogs/:id", async (req, res) => {
  const id = req.params.id;
  const result = await blogsCollection.deleteOne({ _id: new ObjectId(id) });
  res.send(result);
});







    // Send a ping to confirm a successful connection
    // await client.db("admin").command({ ping: 1 });
    // console.log(
    //   "Pinged your deployment. You successfully connected to MongoDB!"
    // );
  } finally {
    // Ensures that the client will close when you finish/error
  }
}
run().catch(console.dir);

app.get("/", (req, res) => {
  res.send("Hello from Secure Tomorrow Server..");
});

app.listen(port, () => {
  console.log(`Secure Tomorrow is running on port http://localhost:${port}`);
});
